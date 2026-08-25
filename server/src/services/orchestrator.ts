import { prisma } from '../db.js';
import { createMessage } from './messageService.js';
import { safeParse } from './activity.js';
import { bus } from './bus.js';
import { logActivity } from './activity.js';
import { runAgentTurn } from './agentRunner.js';
import { createProvider } from './ai/index.js';
import type { ProviderType } from './ai/providerTypes.js';
import type { Agent, Conversation, Project } from '@prisma/client';

export type OrchestratorMode = 'round_robin' | 'moderator' | 'free_for_all';

export interface ProjectSettings {
  orchestrator_type?: OrchestratorMode;
  max_turns?: number;
  agent_order?: string[]; // agent ids; fallback: creation order
  moderator_agent_id?: string | null;
  allow_agent_to_agent?: boolean;
  summary_threshold?: number;
}

export function parseSettings(project: Pick<Project, 'settings'>): ProjectSettings {
  return { ...safeParse(project.settings) };
}

// ---------------------------------------------------------------------------
// Per-conversation serialization: orchestrations for the same conversation run
// strictly sequentially even when many HTTP requests arrive concurrently.
// ---------------------------------------------------------------------------
const chains = new Map<string, Promise<unknown>>();

function enqueue<T>(conversationId: string, task: () => Promise<T>): Promise<T> {
  const prev = chains.get(conversationId) ?? Promise.resolve();
  const next = prev.then(task, task);
  const tracked = next.catch(() => {}); // never rejects; safe to store & compare
  chains.set(conversationId, tracked);
  void tracked.finally(() => {
    if (chains.get(conversationId) === tracked) chains.delete(conversationId); // cleanup when idle
  });
  return next;
}

/** Round-robin cursor per conversation (in-memory; resets on server restart). */
const cursors = new Map<string, number>();

/** Frees per-conversation orchestrator state (called on conversation delete). */
export function forgetConversation(conversationId: string): void {
  chains.delete(conversationId);
  cursors.delete(conversationId);
}

async function activeAgents(conversationId: string): Promise<Agent[]> {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { agentIds: true },
  });
  const ids: string[] = safeParse(conv?.agentIds ?? '[]');
  if (!ids.length) return [];
  const agents = await prisma.agent.findMany({
    where: { id: { in: ids }, isActive: true },
    orderBy: { createdAt: 'asc' },
  });
  return agents;
}

/**
 * Entry point called after a USER message is persisted.
 * Decides which agents respond and in what order, according to project settings.
 */
export async function orchestrateUserMessage(conversationId: string): Promise<void> {
  await enqueue(conversationId, async () => {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { project: true },
    });
    if (!conversation) return;

    const settings = parseSettings(conversation.project);
    const agents = await activeAgents(conversationId);
    if (!agents.length) {
      await postSystemNotice(conversation, 'No active agents in this conversation to respond.');
      return;
    }

    if (conversation.type === 'user_agent') {
      await executeTurns(conversation, [agents[0]], settings);
      return;
    }
    if (conversation.type === 'task_thread') {
      // Task threads are driven by executeTask(), not by chat messages.
      return;
    }

    // ---- Group conversations ------------------------------------------
    const mode: OrchestratorMode = settings.orchestrator_type ?? 'round_robin';
    const maxTurns = Math.max(1, Math.min(Number(settings.max_turns ?? agents.length), 12));
    const order = orderAgents(agents, settings);

    switch (mode) {
      case 'free_for_all': {
        await executeTurns(conversation, order.slice(0, maxTurns), settings);
        break;
      }
      case 'moderator': {
        await runModerated(conversation, order, settings, maxTurns);
        break;
      }
      case 'round_robin':
      default: {
        const cursor = cursors.get(conversationId) ?? 0;
        const picks: Agent[] = [];
        for (let i = 0; i < Math.min(maxTurns, order.length); i++) {
          picks.push(order[(cursor + i) % order.length]);
        }
        cursors.set(conversationId, cursor + picks.length);
        await executeTurns(conversation, picks, settings);
        break;
      }
    }
  });
}

/**
 * Called after an AGENT message is persisted. If agent-to-agent collaboration
 * is enabled, lets the orchestrator continue the chain within budget.
 */
export async function orchestrateAgentFollowUp(
  conversationId: string,
  speakingAgentId: string
): Promise<void> {
  await enqueue(conversationId, async () => {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { project: true },
    });
    if (!conversation || conversation.type !== 'agent_group') return;
    const settings = parseSettings(conversation.project);
    if (!settings.allow_agent_to_agent) return;

    const agents = await activeAgents(conversationId).then((list) =>
      list.filter((a) => a.id !== speakingAgentId)
    );
    if (!agents.length) return;
    const mode: OrchestratorMode = settings.orchestrator_type ?? 'round_robin';

    if (mode === 'moderator') {
      await runModerated(conversation, agents, settings, 1);
    } else if (mode === 'round_robin') {
      const cursor = cursors.get(conversationId) ?? 0;
      const next = agents[cursor % agents.length];
      cursors.set(conversationId, cursor + 1);
      await executeTurns(conversation, [next], settings);
    }
    // free_for_all intentionally does not self-perpetuate on agent messages.
  });
}

async function executeTurns(
  conversation: Conversation & { project: Project },
  agents: Agent[],
  settings: ProjectSettings
): Promise<void> {
  let turns = 0;
  const budget = Math.max(1, Math.min(Number(settings.max_turns ?? agents.length), 12));
  for (const agent of agents) {
    if (turns >= budget) break;
    const result = await runAgentTurn(conversation, agent, { conversationId: conversation.id });
    turns += 1;
    if (!result.ok) break;
    if (await lastMessageRequestedStop(conversation.id)) break; // graceful stop signal
  }
}

/** [STOP] anywhere in the latest message ends the collaboration gracefully. */
async function lastMessageRequestedStop(conversationId: string): Promise<boolean> {
  const lastMsg = await prisma.message.findFirst({
    where: { conversationId },
    orderBy: { seq: 'desc' },
    select: { content: true },
  });
  return Boolean(lastMsg && lastMsg.content.includes('[STOP]'));
}

async function runModerated(
  conversation: Conversation & { project: Project },
  candidates: Agent[],
  settings: ProjectSettings,
  maxTurns: number
): Promise<void> {
  const all = await activeAgents(conversation.id);
  const moderator =
    all.find((a) => a.id === settings.moderator_agent_id) ??
    all.find((a) => /coordinator|manager|moderator/i.test(a.role)) ??
    all[0];
  if (!moderator) return;

  for (let turn = 0; turn < maxTurns; turn++) {
    const next = await pickNextByModerator(conversation, moderator, candidates, conversation.project.userId);
    if (!next) break; // moderator says "conversation can rest"
    const result = await runAgentTurn(conversation, next, { conversationId: conversation.id });
    if (!result.ok) break;
    if (await lastMessageRequestedStop(conversation.id)) break;
  }
}

async function pickNextByModerator(
  conversation: Conversation & { project: Project },
  moderator: Agent,
  candidates: Agent[],
  userId: string
): Promise<Agent | null> {
  try {
    const history = await prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { seq: 'desc' },
      take: 8,
    });
    const roster = candidates.map((a) => `- id: ${a.id} | name: ${a.name} | role: ${a.role}`).join('\n');
    const transcript = [...history]
      .reverse()
      .map((m) => `${m.senderName ?? m.senderType}: ${m.content.slice(0, 500)}`)
      .join('\n');
    const { provider } = await createProvider(userId, moderator.provider as ProviderType);
    const res = await provider.generate({
      model: moderator.model,
      systemPrompt:
        'You are the coordinator of a team of AI agents. Given the roster and recent transcript, decide which single agent should speak next to make progress. Respond with ONLY a JSON object: {"next": "<agent_id>"} or {"next": null} if no response is needed.',
      messages: [
        { role: 'user', content: `ROSTER:\n${roster}\n\nTRANSCRIPT (oldest first):\n${transcript}\n\nWho speaks next? JSON only.` },
      ],
      temperature: 0,
      maxTokens: 120,
    });
    const jsonMatch = /\{[\s\S]*\}/.exec(res.text);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);
    if (typeof parsed.next !== 'string') return null;
    return candidates.find((a) => a.id === parsed.next) ?? null;
  } catch (e) {
    console.error('[orchestrator] moderator decision failed:', e);
    return candidates[0]; // fail-open to first candidate
  }
}

function orderAgents(agents: Agent[], settings: ProjectSettings): Agent[] {
  if (settings.agent_order?.length) {
    const rank = new Map(settings.agent_order.map((id, i) => [id, i]));
    return [...agents].sort(
      (a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999)
    );
  }
  return agents;
}

async function postSystemNotice(conversation: Conversation, text: string) {
  const msg = await createMessage({
    conversationId: conversation.id,
    senderType: 'system',
    senderName: 'System',
    content: text,
    metadata: '{}',
  });
  bus.conversationNewMessage(conversation.projectId, {
    conversationId: conversation.id,
    message: { ...msg, metadata: {} },
  });
}

/**
 * Executes a task with its assigned agent (or auto-picks the first active one).
 * Creates/reuses a dedicated task_thread conversation, runs one tool-enabled turn
 * and updates the task status + result.
 */
export async function executeTask(taskId: string): Promise<void> {
  const task = await prisma.task.findUnique({ where: { id: taskId }, include: { project: true } });
  if (!task) throw new Error('Task not found');

  // Atomic claim: only ONE concurrent caller wins the transition into
  // `in_progress`; losers exit immediately instead of double-running the turn.
  const claimed = await prisma.task.updateMany({
    where: { id: taskId, status: { notIn: ['in_progress'] } },
    data: { status: 'in_progress', updatedAt: new Date() },
  });
  if (claimed.count === 0) return;

  const assigned =
    (task.assignedAgentId
      ? await prisma.agent.findUnique({ where: { id: task.assignedAgentId } })
      : null) ?? (await activeTaskCandidates(task.projectId))[0];
  if (!assigned || !assigned.isActive) {
    await prisma.task.update({ where: { id: taskId }, data: { status: 'failed', result: 'No active agent available' } });
    bus.taskUpdated(task.projectId, { task: await prisma.task.findUniqueOrThrow({ where: { id: taskId } }), event: 'failed' });
    return;
  }

  bus.taskUpdated(task.projectId, { task: await prisma.task.findUniqueOrThrow({ where: { id: taskId } }), event: 'in_progress' });

  // Reuse this task's thread or create one.
  let conv = await prisma.conversation.findFirst({
    where: { projectId: task.projectId, type: 'task_thread', title: `task:${taskId}` },
  });
  if (!conv) {
    conv = await prisma.conversation.create({
      data: {
        projectId: task.projectId,
        title: `task:${taskId}`,
        type: 'task_thread',
        agentIds: JSON.stringify([assigned.id]),
        createdById: task.createdById,
        metadata: JSON.stringify({ taskId }),
      },
    });
  }

  const briefing =
    `# TASK\nTitle: ${task.title}\n\nDescription:\n${task.description ?? '(no description)'}\n\n` +
    `Work on this task now using your tools when needed. When done, write any deliverables into the workspace ` +
    `(e.g. via write_file) and end with a concise final report of what you did. End your reply with DONE if successful or FAILED if you could not complete it.`;

  const result = await runAgentTurn(conv, assigned, { conversationId: conv.id, injectedUserContent: briefing });

  const lastAgentMsg = result.ok
    ? (
        await prisma.message.findFirst({
          where: { conversationId: conv.id, senderType: 'agent', senderId: assigned.id },
          orderBy: { seq: 'desc' },
        })
      )?.content ?? ''
    : '';
  const report = result.ok ? lastAgentMsg : `Agent error: ${result.error}`;
  const succeeded = result.ok && !/\bFAILED\b/.test(lastAgentMsg.slice(-200));
  const status = succeeded ? 'completed' : 'failed';
  await prisma.task.update({
    where: { id: taskId },
    data: { status, result: report.slice(0, 4000), updatedAt: new Date() },
  });
  bus.taskUpdated(task.projectId, { task: await prisma.task.findUniqueOrThrow({ where: { id: taskId } }), event: status });
  await logActivity({
    projectId: task.projectId,
    agentId: assigned.id,
    action: 'task_executed',
    details: { taskId, status, conversationId: conv.id, ...result.usage },
  });
}

async function activeTaskCandidates(projectId: string): Promise<Agent[]> {
  return prisma.agent.findMany({
    where: { projectId, isActive: true },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });
}
