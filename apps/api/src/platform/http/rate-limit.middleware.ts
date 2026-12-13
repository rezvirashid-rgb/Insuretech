import type { NextFunction, Request, Response } from 'express';

/** Minimal in-memory fixed-window limiter for the POC (replace with Redis-backed limiter in the MVP). */
export function rateLimit(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    if (process.env.RATE_LIMIT === 'off') return next();
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { count: 1, reset: now + opts.windowMs }); return next(); }
    if (++h.count > opts.max) {
      res.setHeader('retry-after', Math.ceil((h.reset - now) / 1000));
      return void res.status(429).json({ statusCode: 429, message: 'Too many requests' });
    }
    next();
  };
}
