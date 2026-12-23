import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';

/** Headers of every API answer. `public/_headers` holds the ones of the app itself. */
export const apiHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
};

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * A state-changing request must come from the app's own pages. `SameSite` cookies do not ensure that:
 * all Workers under one account's `workers.dev` subdomain are the same site (ADR-0017).
 */
export const requireOwnOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!READ_METHODS.has(c.req.method) && c.req.header('Origin') !== new URL(c.req.url).origin) {
    return c.json(
      { error: { code: 'WRONG_ORIGIN', message: 'The request did not come from this app' } },
      403,
    );
  }
  await next();
};
