import { env } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import { app } from '../app';
import { givenSession, givenUser, type SyntheticUser } from './accounts';

/** A browser that signs in with Google, and the Google it signs in with. All data is synthetic. */

export const ORIGIN = 'https://epi.example.test';
export const CALLBACK = `${ORIGIN}/api/auth/google/callback`;
export const ACCESS_TOKEN = 'synthetic-google-access-token';

/** Answers the Worker's own requests to Google. Change the returned object to change the answers. */
export function fakeGoogle() {
  const google = {
    profile: {
      sub: 'synthetic-sub-1',
      email: 'staff@example.test',
      name: 'Synthetic Staff',
      email_verified: true,
    } as Record<string, unknown>,
    tokenStatus: 200,
    profileStatus: 200,
    requests: [] as Request[],
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    google.requests.push(request.clone() as Request);
    switch (request.url) {
      case 'https://oauth2.googleapis.com/token':
        return Response.json(
          google.tokenStatus === 200 ? { access_token: ACCESS_TOKEN } : { error: 'invalid_grant' },
          { status: google.tokenStatus },
        );
      case 'https://openidconnect.googleapis.com/v1/userinfo':
        return Response.json(google.profile, { status: google.profileStatus });
      default:
        throw new Error(`No fake for ${request.url}`);
    }
  });
  return google;
}

let addresses = 0;
/** The rate limit counts per address, so every browser gets its own unless a test says otherwise. */
const nextAddress = () => `192.0.2.${++addresses}`;

export type Browser = ReturnType<typeof browser>;

/** A browser as far as sign-in needs one: it keeps cookies and does not follow redirects. */
export function browser(ip = nextAddress(), bindings = env) {
  const cookies = new Map<string, string>();

  async function send(url: string, init: RequestInit = {}) {
    const response = await app.request(
      new URL(url, ORIGIN).href,
      {
        ...init,
        headers: {
          Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
          'CF-Connecting-IP': ip,
          'User-Agent': 'Synthetic Browser/1.0',
          ...(init.headers as Record<string, string> | undefined),
        },
      },
      bindings,
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      if (/Max-Age=0/.test(cookie)) cookies.delete(name!);
      else cookies.set(name!, value!);
    }
    return response;
  }

  /** A request from a page of the app, unless `origin` says otherwise. */
  const sendBody =
    (method: 'POST' | 'PUT' | 'PATCH') =>
    (url: string, body: unknown, origin = ORIGIN) =>
      send(
        url,
        body instanceof FormData
          ? { method, headers: { Origin: origin }, body }
          : {
              method,
              headers: { 'Content-Type': 'application/json', Origin: origin },
              body: typeof body === 'string' ? body : JSON.stringify(body),
            },
      );

  return {
    cookies,
    get: (url: string) => send(url),
    post: sendBody('POST'),
    put: sendBody('PUT'),
    patch: sendBody('PATCH'),
  };
}

/** A browser that already holds a Session of this User. */
export async function signedInAs(user: Partial<SyntheticUser>, ip?: string) {
  const { id } = await givenUser(user);
  const tab = browser(ip);
  const [name, value] = (await givenSession(id)).split('=') as [string, string];
  tab.cookies.set(name, value);
  return tab;
}

export const locationOf = (response: Response) =>
  new URL(response.headers.get('Location')!, ORIGIN);

export async function startAtGoogle(tab: Browser, returnTo?: string) {
  const query = returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  const response = await tab.get(`/api/auth/google${query}`);
  expect(response.status).toBe(302);
  return locationOf(response);
}

export async function signIn(tab: Browser, returnTo?: string) {
  const atGoogle = await startAtGoogle(tab, returnTo);
  return tab.get(`${CALLBACK}?code=synthetic-code&state=${atGoogle.searchParams.get('state')}`);
}

/** What the app answers this browser about its Session. */
export async function sessionOf(tab: Browser) {
  const response = await tab.get('/api/session');
  return { status: response.status, body: (await response.json()) as { user?: unknown } };
}

export async function auditLog() {
  const { results } = await env.DB.prepare(
    'SELECT user_id, email, action, ip_address, user_agent FROM audit_logs ORDER BY rowid',
  ).all();
  return results;
}
