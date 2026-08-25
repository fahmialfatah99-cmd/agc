import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import type { AuthedRequest } from '../middleware/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../errors.js';
import { logActivity, safeParse } from '../services/activity.js';

export const projectsRouter = Router();

const projectBody = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional().nullable(),
  settings: z
    .object({
      orchestrator_type: z.enum(['round_robin', 'moderator', 'free_for_all']).optional(),
      max_turns: z.number().int().min(1).max(12).optional(),
      agent_order: z.array(z.string()).optional(),
      moderator_agent_id: z.string().nullable().optional(),
      allow_agent_to_agent: z.boolean().optional(),
      summary_threshold: z.number().int().min(8).max(100).optional(),
    })
    .partial()
    .optional(),
});

projectsRouter.use(requireAuth);

projectsRouter.get('/', async (req: AuthedRequest, res, next) => {
  try {
    const projects = await prisma.project.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { agents: true, conversations: true, tasks: true, artifacts: true } },
        activityLogs: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
    });
    res.json(
      projects.map((p) => ({
        ...p,
        settings: safeParse(p.settings),
        recentActivity: p.activityLogs.map((l) => ({
          id: l.id,
          action: l.action,
          details: safeParse(l.details),
          createdAt: l.createdAt,
        })),
        activityLogs: undefined,
      }))
    );
  } catch (e) {
    next(e);
  }
});

projectsRouter.post('/', async (req: AuthedRequest, res, next) => {
  try {
    const body = projectBody.parse(req.body);
    const project = await prisma.project.create({
      data: {
        userId: req.user!.id,
        name: body.name,
        description: body.description ?? null,
        settings: JSON.stringify(body.settings ?? {}),
      },
    });
    await logActivity({ projectId: project.id, action: 'project_created', details: { name: project.name } });
    res.status(201).json({ ...project, settings: safeParse(project.settings) });
  } catch (e) {
    next(e);
  }
});

projectsRouter.get('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
      include: { _count: { select: { agents: true, conversations: true, tasks: true, artifacts: true } } },
    });
    if (!project) throw new AppError(404, 'Project not found');
    res.json({ ...project, settings: safeParse(project.settings) });
  } catch (e) {
    next(e);
  }
});

// Shared handler for PUT /api/projects/:id
export async function updateProjectHandler(req: AuthedRequest, res: any, next: any) {
  try {
    const existing = await prisma.project.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
    });
    if (!existing) throw new AppError(404, 'Project not found');
    const body = projectBody.partial().parse(req.body);
    const mergedSettings = { ...safeParse(existing.settings), ...(body.settings ?? {}) };
    const project = await prisma.project.update({
      where: { id: existing.id },
      data: {
        name: body.name ?? existing.name,
        description: body.description === undefined ? existing.description : body.description,
        settings: JSON.stringify(mergedSettings),
      },
    });
    await logActivity({ projectId: project.id, action: 'project_updated', details: {} });
    res.json({ ...project, settings: safeParse(project.settings) });
  } catch (e) {
    next(e);
  }
}
projectsRouter.put('/:id', updateProjectHandler);

projectsRouter.delete('/:id', async (req: AuthedRequest, res, next) => {
  try {
    const existing = await prisma.project.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
    });
    if (!existing) throw new AppError(404, 'Project not found');
    await prisma.project.delete({ where: { id: existing.id } });
    // workspace files are removed by fileService cleanup below
    const { rmWorkspace } = await import('../services/fileService.js');
    rmWorkspace(existing.id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
