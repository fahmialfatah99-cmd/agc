import { Router } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import multer from 'multer';
import path from 'node:path';
import { prisma } from '../db.js';
import { requireAuth, requireProjectAccess, type AuthedRequest } from '../middleware/auth.js';
import { AppError } from '../errors.js';
import {
  listWorkspaceFiles,
  safeWorkspacePath,
  writeFileArtifact,
  normalizeRel,
  ensureNoSymlink,
  statRealFile,
  workspaceDirFor,
} from '../services/fileService.js';
import { guessContentType } from '../services/tools.js';
import { bus } from '../services/bus.js';
import { logActivity } from '../services/activity.js';

export const filesRouter = Router();

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
// Only real extensions. Extensionless files (Dockerfile, .env, README) are
// rejected — they add no collaboration value and widen the attack surface.
const ALLOWED_EXT = new Set([
  'txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'html', 'css',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'ipynb', 'sh', 'sql',
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'pdf', 'zip', 'log', 'ini', 'toml',
]);

function validateUploadName(name: string): void {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new AppError(415, `File type not allowed: .${ext || '(none)'}`);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 5 },
});

// ---- Nested under project ---------------------------------------------------
filesRouter.use('/projects/:projectId/files', requireAuth, requireProjectAccess);

/** Lists Artifact rows merged with any untracked workspace files. */
filesRouter.get('/projects/:projectId/files', async (req: AuthedRequest, res, next) => {
  try {
    const projectId = (req as any).project.id;
    const rows = await prisma.artifact.findMany({
      where: { projectId },
      orderBy: { path: 'asc' },
    });
    const tracked = new Map(rows.map((r) => [r.path, r]));
    // Include workspace files written directly by sandboxed code.
    for (const f of listWorkspaceFiles(projectId)) {
      if (!tracked.has(f.path)) {
        tracked.set(f.path, {
          id: `ws:${f.path}`,
          projectId,
          path: f.path,
          name: f.path.split('/').pop() ?? f.path,
          contentType: 'application/octet-stream',
          size: f.size,
          storageKey: `workspaces/${projectId}/${f.path}`,
          createdBy: null,
          source: 'code_execution',
          createdAt: f.modified,
          updatedAt: f.modified,
        } as any);
      }
    }
    res.json(
      [...tracked.values()].map((r) => ({
        id: r.id,
        path: r.path,
        name: r.name,
        contentType: r.contentType,
        size: r.size,
        source: r.source,
        createdBy: r.createdBy,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }))
    );
  } catch (e) {
    next(e);
  }
});

filesRouter.post(
  '/projects/:projectId/files/upload',
  requireAuth,
  upload.array('files', 5),
  async (req: AuthedRequest, res, next) => {
    try {
      const projectId = (req as any).project.id;
      const reqFiles = (req.files as Express.Multer.File[]) ?? [];
      if (!reqFiles.length) throw new AppError(400, 'No files uploaded');
      const created = [];
      for (const f of reqFiles) {
        validateUploadName(f.originalname);
        const rel = normalizeRel(f.originalname);
        try {
          safeWorkspacePath(projectId, rel);
        } catch {
          throw new AppError(400, `Unsafe filename skipped: ${f.originalname}`);
        }
        const rec = await writeFileArtifact(
          { projectId, path: rel, createdBy: `user:${req.user!.id}`, source: 'upload' },
          f.buffer,
          f.mimetype || 'application/octet-stream'
        );
        created.push(rec);
        await logActivity({
          projectId,
          action: 'file_created',
          details: { path: rec.path, size: rec.size, by: 'user' },
        });
      }
      bus.filesUpdated(projectId);
      res.status(201).json(created);
    } catch (e) {
      next(e);
    }
  }
);

// ---- Item routes ------------------------------------------------------------
filesRouter.get('/files/:id/download', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    let artifact = await prisma.artifact.findFirst({
      where: { id: req.params.id, project: { userId: req.user!.id } },
    });
    if (!artifact && req.params.id.startsWith('ws:')) {
      const projectId = await projectIdForUser(req, String(req.query.projectId ?? ''));
      artifact =
        (await prisma.artifact.findUnique({
          where: { projectId_path: { projectId, path: req.params.id.slice(3) } },
        })) ?? null;
      if (!artifact) {
        // Untracked sandbox output: stream straight from disk after ownership check.
        const abs = safeWorkspacePath(projectId, req.params.id.slice(3));
        statRealFile(abs, workspaceDirFor(projectId));
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${encodeURIComponent(req.params.id.slice(3).split('/').pop() ?? 'file')}"`
        );
        fs.createReadStream(abs).pipe(res);
        return;
      }
    }
    if (!artifact) throw new AppError(404, 'File not found');
    const abs = safeWorkspacePath(artifact.projectId, artifact.path);
    statRealFile(abs, workspaceDirFor(artifact.projectId));
    // Content-Type is never taken from the stored value: it may have been
    // spoofed at upload time and could turn the download into active content.
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(artifact.name)}"`);
    fs.createReadStream(abs).pipe(res);
  } catch (e) {
    next(e);
  }
});

async function projectIdForUser(req: AuthedRequest, projectId: string): Promise<string> {
  if (!projectId) throw new AppError(400, 'projectId query param required');
  const p = await prisma.project.findFirst({ where: { id: projectId, userId: req.user!.id } });
  if (!p) throw new AppError(404, 'Project not found');
  return p.id;
}

filesRouter.get('/files/:id/content', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const resolved = await resolveEditable(req, req.params.id, String(req.query.projectId ?? ''));
    const abs = safeWorkspacePath(resolved.projectId, resolved.path);
    const stat = statRealFile(abs, workspaceDirFor(resolved.projectId));
    if (stat.size > 512 * 1024) throw new AppError(413, 'File too large to display in editor (>512 KB)');
    if (stat.isSymbolicLink()) throw new AppError(400, 'Not a regular file');
    res.json({ content: fs.readFileSync(abs, 'utf8'), path: resolved.path });
  } catch (e) {
    next(e);
  }
});

const updateBody = z.object({
  name: z.string().min(1).max(200).optional(),
  newPath: z.string().min(1).max(400).optional(),
  content: z.string().max(2_000_000).optional(), // text edit support
  projectId: z.string().uuid().optional(), // required only for untracked ws:<path> ids
});

/** Resolves an editable target for both tracked artifacts and untracked workspace files. */
async function resolveEditable(req: AuthedRequest, id: string, explicitProjectId?: string) {
  if (!id.startsWith('ws:')) {
    const artifact = await prisma.artifact.findFirst({
      where: { id, project: { userId: req.user!.id } },
    });
    if (!artifact) throw new AppError(404, 'File not found');
    return { projectId: artifact.projectId, path: artifact.path, artifact };
  }
  const projectId = await projectIdForUser(req, String(explicitProjectId ?? ''));
  const path = normalizeRel(id.slice(3));
  const artifact = await prisma.artifact.findUnique({
    where: { projectId_path: { projectId, path } },
  });
  return { projectId, path, artifact };
}

filesRouter.put('/files/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const body = updateBody.parse(req.body);
    const resolved = await resolveEditable(req, req.params.id, body.projectId);
    const root = workspaceDirFor(resolved.projectId);
    let currentPath = resolved.path;

    // Rename on disk when requested.
    if (body.newPath && body.newPath !== currentPath) {
      const target = normalizeRel(body.newPath);
      safeWorkspacePath(resolved.projectId, target); // throws when unsafe
      const absFrom = safeWorkspacePath(resolved.projectId, currentPath);
      const absTo = safeWorkspacePath(resolved.projectId, target);
      ensureNoSymlink(absFrom, root);
      ensureNoSymlink(absTo, root);
      if (fs.existsSync(absFrom)) {
        fs.mkdirSync(path.dirname(absTo), { recursive: true });
        ensureNoSymlink(absTo, root); // mkdir may have raced a link into place
        fs.renameSync(absFrom, absTo);
      }
      currentPath = target;
    }

    // Write new content (creates the file when missing). writeFileArtifact
    // performs its own symlink checks.
    if (body.content !== undefined) {
      await writeFileArtifact(
        {
          projectId: resolved.projectId,
          path: currentPath,
          createdBy: `user:${req.user!.id}`,
          source: resolved.artifact?.source ?? 'upload',
        },
        body.content,
        resolved.artifact?.contentType ?? guessContentType(currentPath)
      );
    }

    const absFinal = safeWorkspacePath(resolved.projectId, currentPath);
    const size = fs.existsSync(absFinal) ? statRealFile(absFinal, root).size : 0;
    const name = body.name ?? path.posix.basename(currentPath);

    // Keep the Artifact table consistent with disk inside one transaction:
    // - renaming a tracked artifact MOVES its row (no stale duplicate)
    // - renaming onto an existing tracked path replaces that row
    const updated = await prisma.$transaction(async (tx) => {
      if (
        resolved.artifact &&
        resolved.artifact.id &&
        resolved.artifact.path !== currentPath
      ) {
        // Remove any row already occupying the destination path.
        await tx.artifact.deleteMany({
          where: { projectId: resolved.projectId, path: currentPath },
        });
        return tx.artifact.update({
          where: { id: resolved.artifact.id },
          data: {
            path: currentPath,
            name,
            size,
            storageKey: `workspaces/${resolved.projectId}/${currentPath}`,
            updatedAt: new Date(),
          },
        });
      }
      return tx.artifact.upsert({
        where: {
          projectId_path: { projectId: resolved.projectId, path: currentPath },
        },
        create: {
          projectId: resolved.projectId,
          path: currentPath,
          name,
          size,
          contentType: resolved.artifact?.contentType ?? guessContentType(currentPath),
          storageKey: `workspaces/${resolved.projectId}/${currentPath}`,
          createdBy: `user:${req.user!.id}`,
          source: resolved.artifact?.source ?? 'upload',
        },
        update: {
          name,
          size,
          updatedAt: new Date(),
        },
      });
    });
    await logActivity({
      projectId: resolved.projectId,
      action: 'file_updated',
      details: { path: updated.path },
    });
    bus.filesUpdated(resolved.projectId);
    res.json(updated);
  } catch (e) {
    next(e);
  }
});

filesRouter.delete('/files/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const artifact = (await prisma.artifact.findFirst({
      where: { id: req.params.id, project: { userId: req.user!.id } },
    }));
    if (!artifact) throw new AppError(404, 'File not found');
    const abs = safeWorkspacePath(artifact.projectId, artifact.path);
    ensureNoSymlink(abs, workspaceDirFor(artifact.projectId));
    fs.rmSync(abs, { force: true });
    await prisma.artifact.delete({ where: { id: artifact.id } }).catch(() => {});
    await logActivity({
      projectId: artifact.projectId,
      action: 'file_deleted',
      details: { path: artifact.path },
    });
    bus.filesUpdated(artifact.projectId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
