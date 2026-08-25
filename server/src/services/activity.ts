import { prisma } from '../db.js';
import { bus } from './bus.js';

export type ActivityAction =
  | 'project_created'
  | 'project_updated'
  | 'project_deleted'
  | 'agent_created'
  | 'agent_updated'
  | 'agent_deleted'
  | 'agent_toggled'
  | 'message_sent'
  | 'message_received'
  | 'tool_executed'
  | 'code_executed'
  | 'file_created'
  | 'file_updated'
  | 'file_deleted'
  | 'task_created'
  | 'task_updated'
  | 'task_executed'
  | 'memory_summarized'
  | 'error'
  | 'provider_tested';

export async function logActivity(input: {
  projectId: string;
  agentId?: string | null;
  action: ActivityAction;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const entry = await prisma.activityLog.create({
      data: {
        projectId: input.projectId,
        agentId: input.agentId ?? null,
        action: input.action,
        details: JSON.stringify(input.details ?? {}),
      },
    });
    bus.activity(input.projectId, {
      id: entry.id,
      projectId: entry.projectId,
      agentId: entry.agentId,
      action: entry.action,
      details: safeParse(entry.details),
      createdAt: entry.createdAt,
    });
  } catch (e) {
    console.error('[activity] failed to log:', e);
  }
}

export function safeParse(json: string | null | undefined): any {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}
