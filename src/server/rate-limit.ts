import type { NextFunction, Request, Response } from 'express';

/** Limitador en memoria por clave (IP por defecto). Suficiente para una sola instancia. */
export function rateLimit(opts: { windowMs: number; max: number; key?: (req: Request) => string; message?: string }) {
  const hits = new Map<string, { count: number; reset: number }>();
  setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, opts.windowMs).unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = opts.key?.(req) ?? req.ip ?? 'anon';
    const t = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset < t) {
      entry = { count: 0, reset: t + opts.windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    if (entry.count > opts.max) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - t) / 1000));
      res.status(429).json({ error: opts.message ?? 'Demasiadas solicitudes. Intenta de nuevo en un momento.' });
      return;
    }
    next();
  };
}
