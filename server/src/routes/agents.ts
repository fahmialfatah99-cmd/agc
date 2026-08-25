import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth, requireProjectAccess, type AuthedRequest } from '../middleware/auth.js';
import { AppError } from '../errors.js';
import { PROVIDER_TYPES } from '../services/ai/providerTypes.js';
import { MODEL_CATALOG } from '../services/ai/index.js';
import { logActivity } from '../services/activity.js';

export const agentsRouter = Router();

const TOOLS_ALLOWED = [
  'file_read',
  'file_write',
  'code_execution',
  'web_search',
];

const agentBody = z.object({
  name: z.string().min(1).max(80),
  role: z.string().max(120).default(''),
  avatarUrl: z.string().url().max(500).optional().nullable(),
  systemPrompt: z.string().min(1).max(20_000),
  provider: z.enum(PROVIDER_TYPES),
  model: z.string().min(1).max(160),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().int().min(64).max(32_000).default(2048),
  topP: z.number().min(0).max(1).default(1),
  frequencyPenalty: z.number().min(-2).max(2).default(0),
  presencePenalty: z.number().min(-2).max(2).default(0),
  tools: z.array(z.enum(TOOLS_ALLOWED as [string, ...string[]])).default([]),
  memoryEnabled: z.boolean().default(true),
  maxContextMessages: z.number().int().min(4).max(100).default(20),
  isActive: z.boolean().default(true),
});

// ---- Nested collection under a project ------------------------------------
agentsRouter.use('/projects/:projectId/agents', requireAuth, requireProjectAccess);

agentsRouter.get('/projects/:projectId/agents', async (req: AuthedRequest, res, next) => {
  try {
    const agents = await prisma.agent.findMany({
      where: { projectId: (req as any).project.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json(agents);
  } catch (e) {
    next(e);
  }
});

agentsRouter.post('/projects/:projectId/agents', async (req: AuthedRequest, res, next) => {
  try {
    const body = agentBody.parse(req.body);
    const agent = await prisma.agent.create({
      data: { ...body, tools: JSON.stringify(body.tools), projectId: (req as any).project.id },
    });
    await logActivity({
      projectId: (req as any).project.id,
      agentId: agent.id,
      action: 'agent_created',
      details: { name: agent.name, provider: agent.provider, model: agent.model },
    });
    res.status(201).json(agent);
  } catch (e) {
    next(e);
  }
});

// ---- Item routes -----------------------------------------------------------
agentsRouter.get('/agents/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const agent = await prisma.agent.findFirst({
      where: { id: req.params.id, project: { userId: req.user!.id } },
    });
    if (!agent) throw new AppError(404, 'Agent not found');
    res.json(agent);
  } catch (e) {
    next(e);
  }
});

export async function updateAgentHandler(req: AuthedRequest, res: any, next: any) {
  try {
    const existing = await prisma.agent.findFirst({
      where: { id: req.params.id, project: { userId: req.user!.id } },
    });
    if (!existing) throw new AppError(404, 'Agent not found');
    const body = agentBody.partial().parse(req.body);
    const data: Record<string, unknown> = { ...body };
    if (body.tools !== undefined) data.tools = JSON.stringify(body.tools);
    const agent = await prisma.agent.update({ where: { id: existing.id }, data: data as any });
    await logActivity({
      projectId: existing.projectId,
      agentId: agent.id,
      action: 'agent_updated',
      details: { fields: Object.keys(body) },
    });
    res.json(agent);
  } catch (e) {
    next(e);
  }
}
agentsRouter.put('/agents/:id', requireAuth, updateAgentHandler);

agentsRouter.delete('/agents/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const existing = await prisma.agent.findFirst({
      where: { id: req.params.id, project: { userId: req.user!.id } },
    });
    if (!existing) throw new AppError(404, 'Agent not found');
    await prisma.agent.delete({ where: { id: existing.id } });
    await logActivity({ projectId: existing.projectId, action: 'agent_deleted', details: { name: existing.name } });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

agentsRouter.post('/agents/:id/toggle', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const existing = await prisma.agent.findFirst({
      where: { id: req.params.id, project: { userId: req.user!.id } },
    });
    if (!existing) throw new AppError(404, 'Agent not found');
    const agent = await prisma.agent.update({
      where: { id: existing.id },
      data: { isActive: !existing.isActive },
    });
    await logActivity({
      projectId: existing.projectId,
      agentId: agent.id,
      action: 'agent_toggled',
      details: { isActive: agent.isActive },
    });
    res.json(agent);
  } catch (e) {
    next(e);
  }
});

// Model catalog for the agent form dropdowns.
agentsRouter.get('/meta/model-catalog', requireAuth, (_req, res) => {
  res.json(MODEL_CATALOG);
});
