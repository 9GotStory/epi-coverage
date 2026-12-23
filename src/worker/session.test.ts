/**
 * Issue #239 — a Session (CONTEXT.md §51) over HTTP: who it belongs to, when the Worker stops
 * accepting it, and Sign-out. All data is synthetic.
 */
import { sessionAnswerSchema } from '@shared/auth';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from './app';
import { givenSession, givenUser, resetAccounts } from './test/accounts';

const ORIGIN = 'https://epi.example.test';

function getSession(cookie?: string) {
  return app.request(`${ORIGIN}/api/session`, { headers: cookie ? { Cookie: cookie } : {} }, env);
}

function signOut(cookie: string | undefined, origin: string | null = ORIGIN) {
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  if (origin) headers.set('Origin', origin);
  return app.request(`${ORIGIN}/api/session`, { method: 'DELETE', headers }, env);
}

/** The browser is told to forget the Session cookie. */
const forgetsTheCookie = (response: Response) =>
  /^__Host-epi_session=;.*Max-Age=0/.test(response.headers.get('Set-Cookie') ?? '');

beforeEach(resetAccounts);

describe('GET /api/session', () => {
  it('names the User, with the Facility Code as text', async () => {
    await givenUser();

    const response = await getSession(await givenSession('U-1'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      user: {
        id: 'U-1',
        email: 'staff@example.test',
        name: 'ผู้ทดสอบ จำลอง',
        hoscode: '06422',
        role: 'user',
      },
    });
    expect(sessionAnswerSchema.safeParse(body).success).toBe(true);
  });

  it('answers no User to a browser that holds no Session: that is not a Session End', async () => {
    const response = await getSession();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user: null });
  });

  it('answers 401 to a Session it does not know, and the browser forgets it', async () => {
    const response = await getSession('__Host-epi_session=never-issued');

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'SESSION_ENDED' } });
    expect(forgetsTheCookie(response)).toBe(true);
  });

  it('answers 401 to an expired Session', async () => {
    await givenUser();

    const response = await getSession(await givenSession('U-1', { expiresInMs: -1000 }));

    expect(response.status).toBe(401);
    expect(forgetsTheCookie(response)).toBe(true);
  });

  it.each(['pending', 'rejected', '', 'admin', 'Approved'])(
    'answers 401 once the Approval Status is %j, whatever the Role, and for good',
    async (status) => {
      await givenUser({ role: 'superadmin' });
      const cookie = await givenSession('U-1');
      expect((await getSession(cookie)).status).toBe(200);

      await env.DB.prepare('UPDATE users SET status = ?').bind(status).run();
      expect((await getSession(cookie)).status).toBe(401);

      await env.DB.prepare("UPDATE users SET status = 'approved'").run();
      expect((await getSession(cookie)).status).toBe(401);
    },
  );

  it('reads the Role on every request, and names none for a value that is not a Role', async () => {
    await givenUser({ role: 'admin' });
    const cookie = await givenSession('U-1');
    expect(await (await getSession(cookie)).json()).toMatchObject({ user: { role: 'admin' } });

    await env.DB.prepare("UPDATE users SET role = 'Superadmin'").run();

    expect(await (await getSession(cookie)).json()).toMatchObject({ user: { role: null } });
  });
});

describe('DELETE /api/session (Sign-out)', () => {
  it('ends the Session for every tab that still sends it', async () => {
    await givenUser();
    const cookie = await givenSession('U-1');

    const response = await signOut(cookie);

    expect(response.status).toBe(204);
    expect(forgetsTheCookie(response)).toBe(true);
    expect((await getSession(cookie)).status).toBe(401);
  });

  it('leaves the User signed in elsewhere', async () => {
    await givenUser();
    const here = await givenSession('U-1', { id: 'here' });
    const elsewhere = await givenSession('U-1', { id: 'elsewhere' });

    await signOut(here);

    expect((await getSession(elsewhere)).status).toBe(200);
  });

  it('is done already when the Session is gone', async () => {
    expect((await signOut('__Host-epi_session=never-issued')).status).toBe(204);
    expect((await signOut(undefined)).status).toBe(204);
  });

  it.each([
    ['another site', 'https://evil.example.test'],
    ['another Worker of the same account', 'https://other.epi.example.test'],
    ['the same host over http', 'http://epi.example.test'],
    ['a page without an origin', 'null'],
    ['no Origin header', null],
  ])('is refused from %s, and the Session goes on', async (_from, origin) => {
    await givenUser();
    const cookie = await givenSession('U-1');

    const response = await signOut(cookie, origin);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'WRONG_ORIGIN' } });
    expect((await getSession(cookie)).status).toBe(200);
  });
});

describe('every /api/* answer', () => {
  it.each(['/api/session', '/api/health', '/api/does-not-exist'])(
    '%s is never cached and may load nothing',
    async (path) => {
      const response = await app.request(`${ORIGIN}${path}`, {}, env);

      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(response.headers.get('Content-Security-Policy')).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    },
  );
});
