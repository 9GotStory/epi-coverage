/**
 * Issue #239 — sign-in with Google over HTTP: Authorization Code with PKCE, handled by the Worker.
 * Google's token and profile endpoints are faked at the outgoing request. All data is synthetic.
 *
 * Carries over the behaviour of backend/tests/auth-signin-approval.test.cjs (Issues #158, #171, #175):
 * only Approval Status exactly `approved` signs a User in, and a Role never stands in for it.
 */
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './app';
import { givenUser, resetAccounts } from './test/accounts';

const ORIGIN = 'https://epi.example.test';
const CALLBACK = `${ORIGIN}/api/auth/google/callback`;
const ACCESS_TOKEN = 'synthetic-google-access-token';

const profile = { sub: 'synthetic-sub-1', email: 'staff@example.test', name: 'Synthetic Staff' };
let google: {
  profile: Record<string, unknown>;
  tokenStatus: number;
  profileStatus: number;
  requests: Request[];
};

beforeEach(async () => {
  await resetAccounts();
  google = {
    profile: { ...profile, email_verified: true },
    tokenStatus: 200,
    profileStatus: 200,
    requests: [],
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
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

let addresses = 0;
/** The rate limit counts per address, so every browser gets its own unless a test says otherwise. */
const nextAddress = () => `192.0.2.${++addresses}`;

/** A browser as far as sign-in needs one: it keeps cookies and does not follow redirects. */
function browser(ip = nextAddress(), bindings = env) {
  const cookies = new Map<string, string>();
  return {
    cookies,
    async get(url: string, headers: Record<string, string> = {}) {
      const response = await app.request(
        new URL(url, ORIGIN).href,
        {
          headers: {
            Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
            'CF-Connecting-IP': ip,
            'User-Agent': 'Synthetic Browser/1.0',
            ...headers,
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
    },
  };
}

const locationOf = (response: Response) => new URL(response.headers.get('Location')!, ORIGIN);

async function startAtGoogle(tab: ReturnType<typeof browser>, returnTo?: string) {
  const query = returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  const response = await tab.get(`/api/auth/google${query}`);
  expect(response.status).toBe(302);
  return locationOf(response);
}

async function signIn(tab: ReturnType<typeof browser>, returnTo?: string) {
  const atGoogle = await startAtGoogle(tab, returnTo);
  return tab.get(`${CALLBACK}?code=synthetic-code&state=${atGoogle.searchParams.get('state')}`);
}

/** What the app answers this browser about its Session. */
async function sessionOf(tab: ReturnType<typeof browser>) {
  const response = await tab.get('/api/session');
  return { status: response.status, body: (await response.json()) as { user?: unknown } };
}

async function auditLog() {
  const { results } = await env.DB.prepare(
    'SELECT user_id, email, action, ip_address, user_agent FROM audit_logs ORDER BY rowid',
  ).all();
  return results;
}

describe('starting a sign-in', () => {
  it('sends the browser to Google with a state value and a PKCE challenge', async () => {
    const atGoogle = await startAtGoogle(browser());

    expect(atGoogle.origin + atGoogle.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    const query = Object.fromEntries(atGoogle.searchParams);
    expect(query).toMatchObject({
      client_id: 'synthetic-client.apps.example.test',
      redirect_uri: CALLBACK,
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    expect(query.state).toMatch(/^[\w-]{43}$/);
    expect(query.code_challenge).toMatch(/^[\w-]{43}$/);
  });

  it('uses a new state value and challenge every time', async () => {
    const [first, second] = [await startAtGoogle(browser()), await startAtGoogle(browser())];

    expect(first.searchParams.get('state')).not.toBe(second.searchParams.get('state'));
    expect(first.searchParams.get('code_challenge')).not.toBe(
      second.searchParams.get('code_challenge'),
    );
  });

  it.each(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'])(
    'refuses everyone while the Worker has no %s',
    async (name) => {
      const response = await browser(undefined, { ...env, [name]: undefined }).get(
        '/api/auth/google',
      );

      expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=failed`);
    },
  );
});

describe('an approved User', () => {
  it('is signed in for 24 hours with a cookie that page scripts cannot read', async () => {
    await givenUser();
    const tab = browser();

    const response = await signIn(tab);

    expect(response.status).toBe(302);
    expect(locationOf(response).href).toBe(`${ORIGIN}/dashboard`);
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('__Host-epi_session='))!;
    expect(cookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=2592000', // outlives the 24 hours, so that their end can be told (Issue #239)
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
    expect(await sessionOf(tab)).toMatchObject({ status: 200, body: { user: { id: 'U-1' } } });
  });

  it('is asked to sign in again after 24 hours', async () => {
    await givenUser();
    const tab = browser();
    await signIn(tab);
    const signedInAt = Date.now();

    vi.useFakeTimers({ now: signedInAt + 24 * 60 * 60 * 1000 - 5000 });
    try {
      expect((await sessionOf(tab)).status).toBe(200);
      vi.setSystemTime(signedInAt + 24 * 60 * 60 * 1000);
      expect((await sessionOf(tab)).status).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });

  it('proves to Google that it is the app that started the sign-in', async () => {
    await givenUser();
    const tab = browser();
    const atGoogle = await startAtGoogle(tab);

    await tab.get(`${CALLBACK}?code=synthetic-code&state=${atGoogle.searchParams.get('state')}`);

    const [tokenRequest, profileRequest] = google.requests;
    const sent = Object.fromEntries(new URLSearchParams(await tokenRequest!.text()));
    expect(tokenRequest!.method).toBe('POST');
    expect(sent).toMatchObject({
      grant_type: 'authorization_code',
      code: 'synthetic-code',
      redirect_uri: CALLBACK,
      client_id: 'synthetic-client.apps.example.test',
      client_secret: 'synthetic-client-secret',
    });
    // The verifier is the one the challenge was made from (RFC 7636 §4.6)
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(sent.code_verifier),
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(challenge).toBe(atGoogle.searchParams.get('code_challenge'));
    expect(profileRequest!.headers.get('Authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it.each(['user', 'admin', 'superadmin'])('keeps their Role: %s', async (role) => {
    await givenUser({ role });
    const tab = browser();
    await signIn(tab);
    expect((await sessionOf(tab)).body).toMatchObject({ user: { role } });
  });

  it('leaves no Google token, no digest of one and no usable Session id in the database', async () => {
    await givenUser();
    const tab = browser();
    await signIn(tab);

    const tables = await Promise.all(
      ['users', 'sessions', 'audit_logs'].map((table) =>
        env.DB.prepare(`SELECT * FROM ${table}`).all(),
      ),
    );
    const stored = JSON.stringify(tables.map((table) => table.results));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ACCESS_TOKEN));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(tables[1]!.results).toHaveLength(1);
    expect(stored).not.toContain(ACCESS_TOKEN);
    expect(stored).not.toContain(hex);
    expect(stored).not.toContain(tab.cookies.get('__Host-epi_session'));
  });

  it('is written to the Audit Log with the IP address and User-Agent the Worker saw', async () => {
    await givenUser();

    await signIn(browser('203.0.113.7'));

    expect(await auditLog()).toEqual([
      {
        user_id: 'U-1',
        email: 'staff@example.test',
        action: 'login',
        ip_address: '203.0.113.7',
        user_agent: 'Synthetic Browser/1.0',
      },
    ]);
  });
});

describe('the page to return to', () => {
  it('is the one the User was on', async () => {
    await givenUser();
    const response = await signIn(browser(), '/dashboard/epi-1yr?tab=view2');
    expect(locationOf(response).href).toBe(`${ORIGIN}/dashboard/epi-1yr?tab=view2`);
  });

  it.each([
    'https://evil.example.test/',
    '//evil.example.test/',
    '/\\evil.example.test/',
    '/.//evil.example.test/',
    'javascript:alert(1)',
    '',
  ])('never leaves the app: %j', async (returnTo) => {
    await givenUser();
    const response = await signIn(browser(), returnTo);
    // An absolute address, so the browser cannot read a path such as `//host` as another site
    expect(response.headers.get('Location')).toMatch(/^https:\/\/epi\.example\.test\//);
  });
});

describe('a sign-in that gives no Session', () => {
  async function expectNoSession(tab: ReturnType<typeof browser>) {
    expect(tab.cookies.has('__Host-epi_session')).toBe(false);
    expect((await sessionOf(tab)).body).toEqual({ user: null });
  }

  it.each(['user', 'admin', 'superadmin'])(
    'a pending %s is taken to the page that says to wait',
    async (role) => {
      await givenUser({ role, status: 'pending' });
      const tab = browser();

      const response = await signIn(tab);

      expect(locationOf(response).href).toBe(`${ORIGIN}/pending`);
      await expectNoSession(tab);
    },
  );

  it.each(['user', 'admin', 'superadmin'])('a rejected %s is told so', async (role) => {
    await givenUser({ role, status: 'rejected' });
    const tab = browser();

    const response = await signIn(tab);

    expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=rejected`);
    await expectNoSession(tab);
  });

  it.each(['', 'admin', 'Approved', 'suspended'])(
    'a stored status that is not an Approval Status (%j) is refused without naming one',
    async (status) => {
      await givenUser({ role: 'superadmin', status });
      const tab = browser();

      const response = await signIn(tab);

      expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=invalid_status`);
      await expectNoSession(tab);
    },
  );

  it('a refused account is written to the Audit Log', async () => {
    await givenUser({ status: 'rejected' });
    await signIn(browser());
    expect(await auditLog()).toMatchObject([{ user_id: 'U-1', action: 'login_refused' }]);
  });

  it('a Google account without an account here changes nothing', async () => {
    await givenUser({ google_id: 'someone-else' });
    const tab = browser();

    const response = await signIn(tab);

    expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=unregistered`);
    await expectNoSession(tab);
    expect(await auditLog()).toEqual([]);
  });

  it.each([
    ['another state value', (state: string) => `code=synthetic-code&state=x${state.slice(1)}`],
    ['no state value', () => 'code=synthetic-code'],
    ['no code', (state: string) => `state=${state}`],
    ['a sign-in cancelled at Google', (state: string) => `error=access_denied&state=${state}`],
  ])('%s is refused before Google is asked', async (_what, query) => {
    await givenUser();
    const tab = browser();
    const state = (await startAtGoogle(tab)).searchParams.get('state')!;

    const response = await tab.get(`${CALLBACK}?${query(state)}`);

    expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=failed`);
    expect(google.requests).toEqual([]);
    await expectNoSession(tab);
  });

  it('a failed sign-in keeps the page to come back to', async () => {
    const tab = browser();
    const atGoogle = await startAtGoogle(tab, '/admin?tab=users');

    // What Google sends when the person cancels
    const response = await tab.get(
      `${CALLBACK}?error=access_denied&state=${atGoogle.searchParams.get('state')}`,
    );

    expect(locationOf(response).href).toBe(
      `${ORIGIN}/login?signin=failed&returnTo=%2Fadmin%3Ftab%3Dusers`,
    );
  });

  it('a callback in a browser that started no sign-in is refused', async () => {
    await givenUser();
    const state = (await startAtGoogle(browser())).searchParams.get('state');
    const victim = browser();

    const response = await victim.get(`${CALLBACK}?code=synthetic-code&state=${state}`);

    expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=failed`);
    await expectNoSession(victim);
  });

  it('the same callback cannot be used twice', async () => {
    await givenUser();
    const tab = browser();
    const state = (await startAtGoogle(tab)).searchParams.get('state');
    await tab.get(`${CALLBACK}?code=synthetic-code&state=${state}`);

    const again = await tab.get(`${CALLBACK}?code=synthetic-code&state=${state}`);

    expect(locationOf(again).href).toBe(`${ORIGIN}/login?signin=failed`);
  });

  it.each([
    ['refuses the code', () => (google.tokenStatus = 400)],
    ['refuses the profile', () => (google.profileStatus = 401)],
    ['names no account', () => (google.profile = {})],
    [
      'does not answer',
      () => vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError('synthetic outage')),
    ],
  ])('nobody is signed in when Google %s', async (_what, breakGoogle) => {
    await givenUser();
    const tab = browser();
    breakGoogle();

    const response = await signIn(tab);

    expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=failed`);
    await expectNoSession(tab);
  });
});

describe('the first superadmin', () => {
  const FIRST = {
    sub: 'synthetic-first-sub',
    email: 'First.Superadmin@example.test',
    name: 'Synthetic First',
    email_verified: true,
  };

  it('is the configured address, in an empty database', async () => {
    google.profile = FIRST;
    const tab = browser();

    expect(locationOf(await signIn(tab)).pathname).toBe('/dashboard');

    expect((await sessionOf(tab)).body).toMatchObject({
      user: { email: FIRST.email, role: 'superadmin', hoscode: '00588' },
    });
    expect(await auditLog()).toMatchObject([
      { email: FIRST.email, action: 'create_user' },
      { email: FIRST.email, action: 'login' },
    ]);
  });

  it('signs in again as the same User', async () => {
    google.profile = FIRST;
    const [first, second] = [browser(), browser()];
    await signIn(first);
    await signIn(second);
    expect((await sessionOf(second)).body).toEqual((await sessionOf(first)).body);
  });

  it.each([
    ['another address', { ...FIRST, email: 'someone@example.test' }],
    ['an address Google has not verified', { ...FIRST, email_verified: false }],
  ])('is not %s', async (_what, someone) => {
    google.profile = someone;
    const response = await signIn(browser());
    expect(locationOf(response).search).toBe('?signin=unregistered');
  });

  it('is not made once any User exists', async () => {
    await givenUser();
    google.profile = FIRST;
    const response = await signIn(browser());
    expect(locationOf(response).search).toBe('?signin=unregistered');
  });

  it.each([undefined, ''])('is not made when no address is configured (%j)', async (address) => {
    google.profile = { ...FIRST, email: '' };
    const tab = browser(undefined, { ...env, FIRST_SUPERADMIN_EMAIL: address } as typeof env);
    expect(locationOf(await signIn(tab)).search).toBe('?signin=unregistered');
  });
});

describe('rate limit', () => {
  it('stops one address that signs in too often, and no other', async () => {
    const busy = browser('198.51.100.1');
    let response = await busy.get('/api/auth/google');
    for (let i = 0; i < 20; i++) response = await busy.get('/api/auth/google');

    expect(locationOf(response).href).toBe(`${ORIGIN}/login?signin=too_many`);
    expect((await startAtGoogle(browser('198.51.100.2'))).hostname).toBe('accounts.google.com');
  });
});
