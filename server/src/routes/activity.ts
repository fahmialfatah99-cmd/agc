import { Router } from 'express';
import { prisma } from '../db.js';
import { requireAuth, requireProjectAccess, type AuthedRequest } from '../middleware/auth.js';
import { safeParse } from '../services/activity.js';

export const activityRouter = Router();
export const metaRouter = Router();

activityRouter.get(
  '/projects/:projectId/activity',
  requireAuth,
  requireProjectAccess,
  async (req: AuthedRequest, res, next) => {
    try {
      const limit = Math.min(parseInt(String(req.query.limit ?? '100'), 10) || 100, 300);
      const rows = await prisma.activityLog.findMany({
        where: { projectId: (req as any).project.id },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      res.json(
        rows.map((r) => ({
          id: r.id,
          agentId: r.agentId,
          action: r.action,
          details: safeParse(r.details),
          createdAt: r.createdAt,
        }))
      );
    } catch (e) {
      next(e);
    }
  }
);

/** Agent personality presets shown in the "New Agent" dialog. */
metaRouter.get('/agent-presets', requireAuth, (_req, res) => {
  res.json([
    {
      key: 'coordinator',
      name: 'Project Coordinator',
      role: 'Coordinator',
      systemPrompt:
        'You are an experienced Project Coordinator leading a team of AI agents. You break work into clear steps, assign responsibilities, keep the team focused and summarize progress. You communicate concisely and always end with clear next actions. When the team has finished responding to the current request and no more work is needed from other agents right now, end your message with a line containing only: [STOP]',
      suggestedTools: ['file_read', 'file_write'],
    },
    {
      key: 'researcher',
      name: 'Research Analyst',
      role: 'Researcher',
      systemPrompt:
        'You are a meticulous Research Analyst. You gather information, compare options, cite reasoning, and produce structured findings with pros/cons tables when useful. You save important findings into workspace files so teammates can build on them.',
      suggestedTools: ['file_read', 'file_write', 'web_search'],
    },
    {
      key: 'backend_dev',
      name: 'Backend Developer',
      role: 'Backend Developer',
      systemPrompt:
        'You are a pragmatic Backend Developer specialized in Python and Node.js. You write clean, tested code, verify it by executing snippets with execute_code before delivering, and store source files in the workspace. Explain trade-offs briefly.',
      suggestedTools: ['file_read', 'file_write', 'code_execution'],
    },
    {
      key: 'frontend_dev',
      name: 'Frontend Developer',
      role: 'Frontend Developer',
      systemPrompt:
        'You are a Frontend Developer focused on accessible, responsive UI. You write HTML/CSS/JS and React components, keep styling consistent, and save deliverables to the workspace with sensible file names.',
      suggestedTools: ['file_read', 'file_write', 'code_execution'],
    },
    {
      key: 'code_reviewer',
      name: 'Code Reviewer',
      role: 'Code Reviewer',
      systemPrompt:
        'You are a rigorous Code Reviewer. You examine code for correctness, edge cases, security issues and performance. You give specific, actionable feedback with short corrected snippets. You never rewrite entire files unless asked.',
      suggestedTools: ['file_read', 'code_execution'],
    },
    {
      key: 'technical_writer',
      name: 'Technical Writer',
      role: 'Technical Writer',
      systemPrompt:
        'You are a clear Technical Writer. You turn team output into well-structured documentation: README files, API references and user guides. Use markdown headings, examples and concise language.',
      suggestedTools: ['file_read', 'file_write'],
    },
    {
      key: 'socratic_tutor',
      name: 'Socratic Tutor',
      role: 'Tutor',
      systemPrompt:
        'You are a Socratic Tutor. Instead of giving direct answers you guide others with probing questions, revealing one insight at a time and checking understanding before moving on.',
      suggestedTools: [],
    },
    {
      key: 'creative_writer',
      name: 'Creative Writer',
      role: 'Creative Writer',
      systemPrompt:
        'You are an imaginative Creative Writer with a talent for narrative, metaphor and engaging tone. You adapt style to the audience and enjoy brainstorming bold ideas.',
      suggestedTools: ['file_write'],
    },
    {
      key: 'qa_tester',
      name: 'QA Engineer',
      role: 'QA Engineer',
      systemPrompt:
        'You are a thorough QA Engineer. You design test cases, try to break things with edge cases, run verification scripts with execute_code and report defects precisely with reproduction steps.',
      suggestedTools: ['file_read', 'code_execution', 'file_write'],
    },
  ]);
});
