import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db.js';
import { config, workspaceDir } from '../config.js';

export class PathSafetyError extends Error {
  constructor() {
    super('Path escapes the project workspace');
  }
}

/** Resolves a relative path inside a project workspace, blocking traversal. */
export function safeWorkspacePath(projectId: string, relPath: string): string {
  const root = workspaceDir(projectId);
  const clean = relPath.replace(/^[/\\]+/, '');
  const abs = path.resolve(root, clean);
  if (!abs.startsWith(root + path.sep) && abs !== root) throw new PathSafetyError();
  return abs;
}

/**
 * Defense against symlink escape: sandboxed code can create symlinks inside
 * its own workspace pointing anywhere on the host. Every filesystem consumer
 * MUST verify no component of the resolved path is a symbolic link before
 * reading/writing/renaming/deleting. (Lexical checks alone are not enough.)
 */
export function ensureNoSymlink(absPath: string, workspaceRoot: string): void {
  let current = absPath;
  // Walk from the target up to (excluding) the workspace root.
  while (current.startsWith(workspaceRoot + path.sep)) {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(current);
    } catch {
      return; // does not exist yet — nothing to follow
    }
    if (st.isSymbolicLink()) throw new PathSafetyError();
    current = path.dirname(current);
  }
}

/** lstat-guards an existing file and returns its stats. */
export function statRealFile(absPath: string, workspaceRoot: string): fs.Stats {
  ensureNoSymlink(absPath, workspaceRoot);
  const st = fs.lstatSync(absPath); // throws ENOENT if missing
  if (st.isSymbolicLink()) throw new PathSafetyError();
  return st;
}

export function readRealFile(absPath: string, workspaceRoot: string): Buffer {
  statRealFile(absPath, workspaceRoot);
  return fs.readFileSync(absPath);
}

export interface FileRecordInput {
  projectId: string;
  path: string;
  createdBy?: string;
  source?: string;
}

/**
 * Writes a file into the project workspace and upserts the Artifact record.
 * Used by uploads AND by the agents' write_file tool.
 */
export async function writeFileArtifact(
  input: FileRecordInput,
  data: Buffer | string,
  contentType: string
): Promise<{ id: string; path: string; size: number }> {
  const root = workspaceDir(input.projectId);
  const abs = safeWorkspacePath(input.projectId, input.path);
  ensureNoSymlink(abs, root); // never write through a planted link
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  ensureNoSymlink(abs, root); // mkdir could have raced a link into place
  fs.writeFileSync(abs, data, { mode: 0o644 });
  const size = typeof data === 'string' ? Buffer.byteLength(data, 'utf8') : data.length;
  const name = path.posix.basename(normalizeRel(input.path));
  const rec = await prisma.artifact.upsert({
    where: { projectId_path: { projectId: input.projectId, path: normalizeRel(input.path) } },
    create: {
      projectId: input.projectId,
      path: normalizeRel(input.path),
      name,
      size,
      contentType,
      storageKey: `workspaces/${input.projectId}/${normalizeRel(input.path)}`,
      createdBy: input.createdBy,
      source: input.source ?? 'agent',
    },
    update: { size, contentType, updatedAt: new Date(), source: input.source ?? 'agent', name },
  });
  return { id: rec.id, path: rec.path, size };
}

export function normalizeRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/** Lists files in the workspace directory tree (excluding sandbox temp files). */
export function listWorkspaceFiles(
  projectId: string
): Array<{ path: string; size: number; modified: Date }> {
  const root = workspaceDir(projectId);
  const out: Array<{ path: string; size: number; modified: Date }> = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.sandbox') continue;
      const abs = path.join(dir, entry.name);
      try {
        if (entry.isSymbolicLink()) continue; // skip links entirely in listings
        if (entry.isDirectory()) walk(abs);
        else {
          const st = fs.statSync(abs);
          out.push({
            path: path.relative(root, abs).split(path.sep).join('/'),
            size: st.size,
            modified: st.mtime,
          });
        }
      } catch {
        // File vanished mid-walk (e.g. deleted by running sandbox code) or a
        // broken link — skip instead of failing the whole listing endpoint.
      }
    }
  };
  walk(root);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

/** Removes the entire on-disk workspace of a project (used on project delete). */
export function rmWorkspace(projectId: string): void {
  const root = path.join(config.workspacesRoot, projectId);
  fs.rmSync(root, { recursive: true, force: true });
}

/** Workspace root for a project (no mkdir side effect). */
export function workspaceDirFor(projectId: string): string {
  return path.join(config.workspacesRoot, projectId);
}
