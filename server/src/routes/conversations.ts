import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireProjectAccess, type AuthedRequest } from '../middleware/auth.js';
import { AppError } from '../errors.js';
import { safeParse } from '../services/activity.js';
import { forgetConversation } from '../services/orchestrator.js';

export const conversationsRouter = Router();

// ---- Nested under project ---------------------------------------------------
conversationsRouter.use('/projects/:projectId/conversations', requireAuth, requireProjectAccess);

conversationsRouter.get('/projects/:projectId/conversations', async (req: AuthedRequest, res, next) => {
  try {
    const rows = await prisma.conversation.findMany({
      where: { projectId: (req as any).project.id },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { messages: true } } },
    });
    res.json(
      rows.map((c) => ({
        id: c.id,
        projectId: c.projectId,
        title: c.title,
        type: c.type,
        agentIds: safeParse(c.agentIds),
        metadata: safeParse(c.metadata),
        messageCount: c._count.messages,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      }))
    );
  } catch (e) {
    next(e);
  }
});

const createConvBody = z.object({
  title: z.string().max(200).optional(),
  type: z.enum(['user_agent', 'agent_group']).default('agent_group'),
  agentIds: z.array(z.string().uuid()).min(1).max(12),
});

conversationsRouter.post('/projects/:projectId/conversations', async (req: AuthedRequest, res, next) => {
  try {
    const body = createConvBody.parse(req.body);
    if (body.type === 'user_agent' && body.agentIds.length !== 1) {
      throw new AppError(422, 'A user_agent conversation requires exactly one agent');
    }
    const agents = await prisma.agent.findMany({
      where: { id: { in: body.agentIds }, projectId: (req as any).project.id },
      select: { id: true },
    });
    if (agents.length !== new Set(body.agentIds).size) {
      throw new AppError(422, 'One or more agents do not belong to this project');
    }
    const conv = await prisma.conversation.create({
      data: {
        projectId: (req as any).project.id,
        title: body.title ?? null,
        type: body.type,
        agentIds: JSON.stringify([...new Set(body.agentIds)]),
        createdById: req.user!.id,
      },
    });
    res.status(201).json({
      id: conv.id,
      projectId: conv.projectId,
      title: conv.title,
      type: conv.type,
      agentIds: safeParse(conv.agentIds),
      metadata: {},
      messageCount: 0,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
    });
  } catch (e) {
    next(e);
  }
});

// ---- Item routes ------------------------------------------------------------
function convWhere(req: AuthedRequest) {
  return { id: String(req.params.id), project: { userId: req.user!.id } };
}

conversationsRouter.get('/conversations/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const conv = await prisma.conversation.findFirst({
      where: convWhere(req),
      include: { _count: { select: { messages: true } } },
    });
    if (!conv) throw new AppError(404, 'Conversation not found');
    const agentIds: string[] = safeParse(conv.agentIds);
    const agents = agentIds.length
      ? await prisma.agent.findMany({
          where: { id: { in: agentIds } },
          select: {
            id: true,
            name: true,
            role: true,
            avatarUrl: true,
            provider: true,
            model: true,
            isActive: true,
          },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    res.json({
      id: conv.id,
      projectId: conv.projectId,
      title: conv.title,
      type: conv.type,
      agentIds,
      metadata: safeParse(conv.metadata),
      agents,
      messageCount: conv._count.messages,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
    });
  } catch (e) {
    next(e);
  }
});

conversationsRouter.delete('/conversations/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const conv = await prisma.conversation.findFirst({ where: convWhere(req) });
    if (!conv) throw new AppError(404, 'Conversation not found');
    await prisma.conversation.delete({ where: { id: conv.id } });
    forgetConversation(conv.id); // free orchestrator chain + round-robin cursor
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
