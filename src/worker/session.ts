import { roleSchema, type SessionUser } from '@shared/auth';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from './env';

/** Sessions (ADR-0017). The browser holds a random id; D1 holds only its SHA-256. */

const SESSION_COOKIE = 'epi_session';
const SESSION_SECONDS = 24 * 60 * 60;
/** D1 decides when a Session ends. The cookie outlives it, so that the browser can still be told. */
const COOKIE_SECONDS = 30 * SESSION_SECONDS;

/** Path=/, Secure and no Domain are what the `__Host-` prefix demands. */
export const HOST_COOKIE = {
  prefix: 'host',
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'Lax',
} as const;

export function randomToken() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** What D1 stores in place of an id that only the browser may know. */
export async function hashOf(id: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Prepares a new Session. Run `statements` in the same batch as the rest of the sign-in, and call
 * `sendCookie` once they are committed.
 */
export async function newSession(c: Context<AppEnv>, userId: string, now: Date) {
  const id = randomToken();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_SECONDS * 1000).toISOString();

  return {
    statements: [
      c.env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(createdAt),
      c.env.DB.prepare(
        'INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      ).bind(await hashOf(id), userId, createdAt, expiresAt),
    ],
    sendCookie: () => setCookie(c, SESSION_COOKIE, id, { ...HOST_COOKIE, maxAge: COOKIE_SECONDS }),
  };
}

/** Sign-out and Session End: the Session is gone from D1 and from the browser. */
export async function endSession(c: Context<AppEnv>) {
  const id = getCookie(c, SESSION_COOKIE, 'host');
  if (!id) return;
  await c.env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?')
    .bind(await hashOf(id))
    .run();
  deleteCookie(c, SESSION_COOKIE, HOST_COOKIE);
}

/**
 * The User of this request, `null` when the browser sent no Session, or `'ended'` when the Worker no
 * longer accepts the one it sent, which is then deleted. Role, Approval Status and Facility Code are read on every request.
 */
export async function readSession(c: Context<AppEnv>): Promise<SessionUser | null | 'ended'> {
  const id = getCookie(c, SESSION_COOKIE, 'host');
  if (!id) return null;

  const user = await c.env.DB.prepare(
    `SELECT users.id, email, name, hoscode, role
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE id_hash = ? AND expires_at > ? AND status = 'approved'`,
  )
    .bind(await hashOf(id), new Date().toISOString())
    .first<Omit<SessionUser, 'role'> & { role: string }>();

  if (!user) {
    await endSession(c);
    return 'ended';
  }
  return { ...user, role: roleSchema.safeParse(user.role).data ?? null };
}
