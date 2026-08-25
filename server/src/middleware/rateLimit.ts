import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// Periodically sweep expired buckets so the map doesn't grow unbounded.
let lastSweep = Date.now();
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets) if (b.resetAt < now) buckets.delete(k);
}

/**
 * Fixed-window in-memory rate limiter.
 * keyFn decides the identity (userId when authenticated, IP otherwise).
 */
export function rateLimit(opts: { windowMs: number; max: number; keyPrefix: string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const identity = (req as any).user?.id ?? req.ip ?? 'anonymous';
    const key = `${opts.keyPrefix}:${identity}`;
    const now = Date.now();
    sweep(now);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', opts.max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, opts.max - bucket.count));
    res.setHeader('X-RateLimit-Reset', Math.ceil(bucket.resetAt / 1000));
    if (bucket.count > opts.max) {
      const retryIn = Math.ceil((bucket.resetAt - now) / 1000);
      res.setHeader('Retry-After', retryIn);
      next(new AppError(429, `Rate limit exceeded. Retry in ${retryIn}s`));
      return;
    }
    next();
  };
}

export const globalLimiter = rateLimit({ windowMs: 60_000, max: 600, keyPrefix: 'global' });
export const aiLimiter = rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'ai' });
export const authLimiter = rateLimit({ windowMs: 15 * 60_000, max: 30, keyPrefix: 'auth' });
