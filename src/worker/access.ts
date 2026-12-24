import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';
import { readSession } from './session';

/** The one meaning of `401` (ADR-0018). */
export function sessionEnded(c: Context<AppEnv>) {
  return c.json(
    { error: { code: 'SESSION_ENDED', message: 'This Session is no longer accepted' } },
    401,
  );
}

/**
 * Lets a signed-in User through as `c.var.user`. A browser without a Session is told of a Session End
 * too: only a page that knew a User asks, so another tab has signed out (ADR-0017).
 */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await readSession(c);
  if (user === null || user === 'ended') return sessionEnded(c);
  c.set('user', user);
  await next();
};

/** Runs after `requireUser`. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { role } = c.var.user;
  if (role !== 'admin' && role !== 'superadmin') {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Admin access required.' } }, 403);
  }
  await next();
};
