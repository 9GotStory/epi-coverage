import type { SessionUser } from '@shared/auth';
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from './env';
import { readSession } from './session';

/** The District Office Facility Code (`CONTEXT.md` §8). It stands for every Facility. */
export const DISTRICT_OFFICE = '00588';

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

const isAdmin = ({ role }: SessionUser) => role === 'admin' || role === 'superadmin';

/**
 * The Facility whose individual-level data a User gets, `DISTRICT_OFFICE` for all of them, or `''` for
 * none. Only administrators and the District Office may choose; for anyone else `requested` is ignored.
 */
export function visibleFacility(user: SessionUser, requested: string | undefined): string {
  const seesDistrict = isAdmin(user) || user.hoscode === DISTRICT_OFFICE;
  return seesDistrict ? requested || DISTRICT_OFFICE : user.hoscode;
}

/** Runs after `requireUser`. */
export const requireSuperadmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.var.user.role !== 'superadmin') {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Superadmin access required.' } }, 403);
  }
  await next();
};

/** Runs after `requireUser`. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isAdmin(c.var.user)) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Admin access required.' } }, 403);
  }
  await next();
};
