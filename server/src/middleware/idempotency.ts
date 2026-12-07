import { NextFunction, Request, Response } from "express";

interface CachedResponse {
  status: number;
  body: unknown;
  expiresAt: number;
}

const idempotencyStore = new Map<string, CachedResponse>();

// Prune expired keys periodically
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of idempotencyStore.entries()) {
    if (v.expiresAt < now) idempotencyStore.delete(k);
  }
}, 5 * 60 * 1000).unref();

export function idempotencyMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!["POST", "PUT", "PATCH"].includes(req.method)) {
    return next();
  }

  const key = req.headers["x-idempotency-key"] as string | undefined;
  if (!key || key.length < 8) {
    return next();
  }

  const cacheKey = `${req.method}:${req.originalUrl}:${key}`;
  const cached = idempotencyStore.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return res.status(cached.status).json(cached.body);
  }

  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      idempotencyStore.set(cacheKey, {
        status: res.statusCode,
        body,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return originalJson(body);
  };

  next();
}
