import bcrypt from 'bcryptjs';
import { prisma } from './db.js';

/**
 * Idempotent demo seed: creates demo@aace.local with a sample project,
 * three agents (Coordinator / Researcher / Coder) and a welcome group chat.
 */
export async function seedDemo(): Promise<void> {
  const email = 'demo@aace.local';
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return;

  const user = await prisma.user.create({
    data: {
      email,
      name: 'Demo User',
      passwordHash: await bcrypt.hash('demo12345', 10),
    },
  });

  const project = await prisma.project.create({
    data: {
      userId: user.id,
      name: 'Demo Project',
      description:
        'A sample project to explore multi-agent collaboration. Add your provider API keys in Settings, then say hello in the team chat.',
      settings: JSON.stringify({
        orchestrator_type: 'round_robin',
        max_turns: 3,
        allow_agent_to_agent: false,
      }),
    },
  });

  const base = {
    projectId: project.id,
    temperature: 0.7,
    maxTokens: 2048,
    tools: JSON.stringify(['file_read', 'file_write']),
    memoryEnabled: true,
    isActive: true,
  };

  const coordinator = await prisma.agent.create({
    data: {
      ...base,
      name: 'Ada',
      role: 'Project Coordinator',
      systemPrompt:
        'You are Ada, an experienced Project Coordinator leading a small team of AI agents. You break work into clear steps, delegate to the right teammate and summarize progress concisely. When nothing further needs to be said by other agents right now, end your message with a line containing only: [STOP]',
    },
  });
  await prisma.agent.create({
    data: {
      ...base,
      name: 'Rex',
      role: 'Researcher',
      systemPrompt:
        'You are Rex, a meticulous Research Analyst. You gather information, structure findings clearly and save useful notes into workspace files so your teammates can build on them. Be factual and concise.',
      tools: JSON.stringify(['file_read', 'file_write', 'web_search']),
    },
  });
  await prisma.agent.create({
    data: {
      ...base,
      name: 'Bolt',
      role: 'Backend Developer',
      systemPrompt:
        'You are Bolt, a pragmatic Backend Developer specialized in Python and JavaScript. You verify code by executing it in the sandbox before delivering, and you store source files in the workspace.',
      tools: JSON.stringify(['file_read', 'file_write', 'code_execution']),
    },
  });

  await prisma.conversation.create({
    data: {
      projectId: project.id,
      title: 'Team Room',
      type: 'agent_group',
      agentIds: JSON.stringify([coordinator.id]),
      createdById: user.id,
    },
  });

  console.log('[seed] Demo account ready → demo@aace.local / demo12345');
}
