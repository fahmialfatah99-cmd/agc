import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireProjectAccess, type AuthedRequest } from '../middleware/auth.js';
import { aiLimiter } from '../middleware/rateLimit.js';
import { AppError } from '../errors.js';
import { bus } from '../services/bus.js';
import { logActivity } from '../services/activity.js';
import { executeTask } from '../services/orchestrator.js';

export const tasksRouter = Router();

const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'failed'] as const;
const PRIORITIES = ['low', 'medium', 'high'] as const;

const taskBody = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(8000).optional().nullable(),
  assignedAgentId: z.string().uuid().nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  parentTaskId: z.string().uuid().optional().nullable(),
});

tasksRouter.use('/projects/:projectId/tasks', requireAuth, requireProjectAccess);

tasksRouter.get('/projects/:projectId/tasks', async (req: AuthedRequest, res, next) => {
  try {
    const tasks = await prisma.task.findMany({
      where: { projectId: (req as any).project.id },
      orderBy: [{ createdAt: 'asc' }],
      include: { assignedAgent: { select: { id: true, name: true, avatarUrl: true } } },
    });
    res.json(tasks);
  } catch (e) {
    next(e);
  }
});

tasksRouter.post('/projects/:projectId/tasks', async (req: AuthedRequest, res, next) => {
  try {
    const body = taskBody.parse(req.body);
    if (body.assignedAgentId) {
      const agent = await prisma.agent.findFirst({
        where: { id: body.assignedAgentId, projectId: (req as any).project.id },
      });
      if (!agent) throw new AppError(422, 'Assigned agent not in this project');
    }
    const task = await prisma.task.create({
      data: {
        projectId: (req as any).project.id,
        title: body.title,
        description: body.description ?? null,
        assignedAgentId: body.assignedAgentId ?? null,
        status: body.status ?? 'pending',
        priority: body.priority ?? 'medium',
        parentTaskId: body.parentTaskId ?? null,
        createdById: `user:${req.user!.id}`,
      },
      include: { assignedAgent: { select: { id: true, name: true, avatarUrl: true } } },
    });
    bus.taskUpdated((req as any).project.id, { task, event: 'created' });
    await logActivity({ projectId: (req as any).project.id, action: 'task_created', details: { title: task.title } });
    res.status(201).json(task);
  } catch (e) {
    next(e);
  }
});

async function findTask(req: AuthedRequest) {
  const task = await prisma.task.findFirst({
    where: { id: req.params.id, project: { userId: req.user!.id } },
  });
  if (!task) throw new AppError(404, 'Task not found');
  return task;
}

tasksRouter.put('/tasks/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const existing = await findTask(req);
    const body = taskBody.partial().parse(req.body);
    if (body.assignedAgentId) {
      const agent = await prisma.agent.findFirst({
        where: { id: body.assignedAgentId, projectId: existing.projectId },
      });
      if (!agent) throw new AppError(422, 'Assigned agent not in this project');
    }
    const task = await prisma.task.update({
      where: { id: existing.id },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.assignedAgentId !== undefined ? { assignedAgentId: body.assignedAgentId } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
      },
      include: { assignedAgent: { select: { id: true, name: true, avatarUrl: true } } },
    });
    bus.taskUpdated(existing.projectId, { task, event: 'updated' });
    await logActivity({
      projectId: existing.projectId,
      action: 'task_updated',
      agentId: task.assignedAgentId,
      details: { taskId: task.id, status: task.status },
    });
    res.json(task);
  } catch (e) {
    next(e);
  }
});

tasksRouter.delete('/tasks/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const existing = await findTask(req);
    await prisma.task.delete({ where: { id: existing.id } });
    bus.taskUpdated(existing.projectId, { task: { id: existing.id }, event: 'deleted' });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

tasksRouter.post('/tasks/:id/assign', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const existing = await findTask(req);
    const { agentId } = z.object({ agentId: z.string().uuid() }).parse(req.body);
    const agent = await prisma.agent.findFirst({
      where: { id: agentId, projectId: existing.projectId },
    });
    if (!agent) throw new AppError(422, 'Agent not in this project');
    const task = await prisma.task.update({
      where: { id: existing.id },
      data: { assignedAgentId: agentId },
      include: { assignedAgent: { select: { id: true, name: true, avatarUrl: true } } },
    });
    bus.taskUpdated(existing.projectId, { task, event: 'assigned' });
    res.json(task);
  } catch (e) {
    next(e);
  }
});

/** Runs the assigned (or best-fit) agent on the task with full tool access. */
tasksRouter.post(
  '/tasks/:id/execute',
  requireAuth,
  aiLimiter,
  async (req: AuthedRequest, res, next) => {
    try {
      const task = await findTask(req);
      void executeTask(task.id).catch((e) => console.error('[tasks] execute failed:', e));
      res.status(202).json({ ok: true, message: 'Task execution started; follow progress in the activity feed.' });
    } catch (e) {
      next(e);
    }
  }
);

/** Messages of a task's dedicated thread (used by the UI to show progress). */
tasksRouter.get('/tasks/:id/messages', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const task = await findTask(req);
    const conv = await prisma.conversation.findFirst({
      where: { projectId: task.projectId, type: 'task_thread', title: `task:${task.id}` },
    });
    if (!conv) return res.json({ conversationId: null, messages: [] });
    const messages = await prisma.message.findMany({
      where: { conversationId: conv.id },
      orderBy: { seq: 'asc' },
    });
    res.json({ conversationId: conv.id, messages });
  } catch (e) {
    next(e);
  }
});
