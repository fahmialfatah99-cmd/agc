import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db.js';
import { AppError } from '../errors.js';

export interface AuthedRequest extends Request {
  user?: { id: string; email: string };
}

export interface TokenPayload {
  sub: string;
  email: string;
  type: 'access' | 'refresh';
}

export function signAccessToken(user: { id: string; email: string }): string {
  return jwt.sign({ sub: user.id, email: user.email, type: 'access' }, process.env.JWT_SECRET!, {
    expiresIn: '15m',
  });
}

export function signRefreshToken(user: { id: string; email: string }): string {
  // `jti` guarantees uniqueness even for tokens signed within the same second
  // (same iat/exp would otherwise produce identical hashes and trip the
  // unique constraint on RefreshToken.tokenHash).
  return jwt.sign(
    { sub: user.id, email: user.email, type: 'refresh', jti: crypto.randomUUID() },
    process.env.JWT_SECRET!,
    { expiresIn: '7d' }
  );
}

export function hashToken(token: string): string {
  return jwt.sign(token, process.env.JWT_SECRET!); // deterministic HMAC as hash
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, process.env.JWT_SECRET!) as TokenPayload;
}

/** Requires a valid Bearer access token. Attaches req.user. */
export async function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new AppError(401, 'Missing access token');
    const payload = verifyToken(header.slice(7));
    if (payload.type !== 'access') throw new AppError(401, 'Invalid token type');
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw new AppError(401, 'User no longer exists');
    req.user = { id: user.id, email: user.email };
    next();
  } catch (e) {
    if (e instanceof AppError) return next(e);
    next(new AppError(401, 'Invalid or expired token'));
  }
}

export async function maybeAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const payload = verifyToken(header.slice(7));
      if (payload.type === 'access') {
        const user = await prisma.user.findUnique({ where: { id: payload.sub } });
        if (user) req.user = { id: user.id, email: user.email };
      }
    } catch {
      /* anonymous */
    }
  }
  next();
}

/** Ensures :projectId belongs to the authenticated user; attaches it. */
export async function requireProjectAccess(req: AuthedRequest, _res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new AppError(401, 'Unauthorized');
    const projectId =
      (req.params.projectId as string) ?? (req.params.id as string) ?? (req.body?.projectId as string);
    if (!projectId) throw new AppError(400, 'Missing project id');
    const project = await prisma.project.findFirst({
      where: { id: projectId, userId: req.user.id },
    });
    if (!project) throw new AppError(404, 'Project not found');
    (req as any).project = project;
    next();
  } catch (e) {
    next(e);
  }
}
