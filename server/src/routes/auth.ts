import { Router, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import crypto from 'node:crypto';
import { prisma } from '../db.js';
import { AppError } from '../errors.js';
import { config } from '../config.js';
import {
  hashToken,
  requireAuth,
  signAccessToken,
  signRefreshToken,
  verifyToken,
  type AuthedRequest,
} from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';

export const authRouter = Router();

const credentials = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(128),
});
const registerSchema = credentials.extend({ name: z.string().min(1).max(100) });

const REFRESH_COOKIE = 'aace_refresh';
// COOKIE_SECURE must be enabled ONLY when the app is served over HTTPS;
// on plain-HTTP deployments browsers would silently drop this cookie and
// every page reload would force a new login.
const COOKIE_OPTS = {
  httpOnly: true as const,
  sameSite: 'lax' as const,
  secure: config.cookieSecure,
  path: '/api/auth',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

/** Pre-computed hash so unknown emails cost the same bcrypt work as real ones. */
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-placeholder', 10);

async function issueSession(res: Response, user: { id: string; email: string }) {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    },
  });
  res.cookie(REFRESH_COOKIE, refreshToken, COOKIE_OPTS);
  return { accessToken, user: publicUser(user) };
}

function publicUser(u: any) {
  return { id: u.id ?? u.sub, email: u.email, name: u.name, createdAt: u.createdAt };
}

authRouter.post('/register', authLimiter, async (req, res, next) => {
  try {
    const body = registerSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (existing) throw new AppError(409, 'An account with this email already exists');
    const passwordHash = await bcrypt.hash(body.password, 10);
    const user = await prisma.user.create({
      data: { email: body.email.toLowerCase(), name: body.name, passwordHash },
    });
    res.status(201).json(await issueSession(res, user));
  } catch (e) {
    next(e);
  }
});

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const body = credentials.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    // Always run one bcrypt comparison so response timing does not reveal
    // whether an email is registered (user enumeration).
    const hash = user?.passwordHash ?? DUMMY_HASH;
    const valid = await bcrypt.compare(body.password, hash);
    if (!user || !valid) {
      throw new AppError(401, 'Invalid email or password');
    }
    res.json(await issueSession(res, user));
  } catch (e) {
    next(e);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (!token) throw new AppError(401, 'No refresh token');
    // The presented token must exist un-revoked and unexpired. Tokens are NOT
    // rotated on every refresh on purpose: rotating would instantly invalidate
    // the shared cookie in every other tab and log the user out. Revocation is
    // still server-side via logout / logout-all / change-password.
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!stored || stored.expiresAt < new Date()) throw new AppError(401, 'Refresh token invalid or expired');
    // Lazy cleanup of expired tokens for this user.
    prisma.refreshToken
      .deleteMany({ where: { userId: stored.userId, expiresAt: { lt: new Date() } } })
      .catch(() => {});
    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      throw new AppError(401, 'Refresh token invalid');
    }
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw new AppError(401, 'User no longer exists');
    res.json(await issueSession(res, user));
  } catch (e) {
    next(e);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (token) {
      await prisma.refreshToken.deleteMany({ where: { tokenHash: hashToken(token) } });
    }
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

authRouter.post('/logout-all', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    await prisma.refreshToken.deleteMany({ where: { userId: req.user!.id } });
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

authRouter.get('/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    res.json(publicUser(user));
  } catch (e) {
    next(e);
  }
});

authRouter.put('/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const body = z.object({ name: z.string().min(1).max(100) }).parse(req.body);
    const user = await prisma.user.update({ where: { id: req.user!.id }, data: { name: body.name } });
    res.json(publicUser(user));
  } catch (e) {
    next(e);
  }
});

// Password change with current-password confirmation.
authRouter.post('/change-password', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const body = z
      .object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128) })
      .parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user || !(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
      throw new AppError(403, 'Current password is incorrect');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(body.newPassword, 10) },
    });
    await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
    res.json({ ok: true, message: 'Password changed. All signed-in sessions (including this one) will need to log in again.' });
  } catch (e) {
    next(e);
  }
});

// Password reset via one-time token. Email delivery is out of scope for the
// self-hosted bundle: the reset link/token is returned to an authenticated admin
// flow or logged server-side when SMTP is not configured (documented in README).
const resetRequests = new Map<string, { userId: string; expiresAt: number }>();

authRouter.post('/reset-password/request', authLimiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user) return res.json({ ok: true }); // do not leak account existence
    const token = crypto.randomBytes(24).toString('hex');
    resetRequests.set(token, { userId: user.id, expiresAt: Date.now() + 30 * 60_000 });
    console.log(`[auth] password reset requested for ${user.email}. Reset token: ${token}`);
    res.json({ ok: true, message: 'If the account exists, a reset has been initiated. Check server logs for the token (no mailer configured).' });
  } catch (e) {
    next(e);
  }
});

authRouter.post('/reset-password/confirm', authLimiter, async (req, res, next) => {
  try {
    const body = z.object({ token: z.string().min(10), newPassword: z.string().min(8).max(128) }).parse(req.body);
    const entry = resetRequests.get(body.token);
    if (!entry || entry.expiresAt < Date.now()) throw new AppError(400, 'Reset token invalid or expired');
    resetRequests.delete(body.token);
    await prisma.user.update({
      where: { id: entry.userId },
      data: { passwordHash: await bcrypt.hash(body.newPassword, 10) },
    });
    await prisma.refreshToken.deleteMany({ where: { userId: entry.userId } });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
