/**
 * Issue #240 — registration over HTTP: a person without an account signs in with Google, chooses their
 * Facility and gets an account that waits for approval. All data is synthetic.
 *
 * Carries over the behaviour of backend/tests/auth-create-user.test.cjs and the registration path of
 * backend/tests/auth-signin-approval.test.cjs (Issues #72, #158). The GAS token checks have no counterpart:
 * the browser holds no Google token to send (googleSignIn.test.ts).
 */
import { registrationAnswerSchema } from '@shared/registration';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { givenFacilities, givenUser, resetAccounts } from './test/accounts';
import {
  ACCESS_TOKEN,
  auditLog,
  browser,
  fakeGoogle,
  locationOf,
  ORIGIN,
  sessionOf,
  signIn,
  type Browser,
} from './test/signIn';

const NURSE = {
  sub: 'synthetic-new-sub',
  email: 'nurse@example.test',
  name: 'ข้อมูลจำลอง',
  email_verified: true,
};

let google: ReturnType<typeof fakeGoogle>;

beforeEach(async () => {
  await resetAccounts();
  await givenFacilities();
  google = fakeGoogle();
  google.profile = NURSE;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function users() {
  const { results } = await env.DB.prepare('SELECT * FROM users ORDER BY rowid').all();
  return results;
}

/** What the page that asks for the Facility is told. */
async function registrationOf(tab: Browser) {
  const response = await tab.get('/api/registration');
  expect(response.status).toBe(200);
  return ((await response.json()) as { registration: unknown }).registration;
}

const register = (tab: Browser, hoscode: unknown) => tab.post('/api/registration', { hoscode });

async function newPerson(ip?: string) {
  const tab = browser(ip);
  await signIn(tab);
  return tab;
}

/** The registrations the server holds between Google and the Facility. */
async function held() {
  return (await env.DB.prepare('SELECT * FROM registrations').all()).results;
}

/** Every refusal says why, and writes no account and no Audit Log event. */
async function expectRefused(
  response: Response,
  status: number,
  code: string,
  accountsBefore: number = 0,
) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code, message: expect.any(String) } });
  expect(await users()).toHaveLength(accountsBefore);
  expect(await auditLog()).toEqual([]);
}

describe('a person without an account', () => {
  it('chooses a Facility after signing in with Google and gets an account that waits for approval', async () => {
    const tab = browser();

    expect(locationOf(await signIn(tab)).href).toBe(`${ORIGIN}/setup`);
    expect((await register(tab, '06422')).status).toBe(204);

    expect(await users()).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        google_id: 'synthetic-new-sub',
        email: 'nurse@example.test',
        name: 'ข้อมูลจำลอง',
        hoscode: '06422',
        role: 'user',
        status: 'pending',
        created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
        last_login: null,
      },
    ]);
    expect((await sessionOf(tab)).body).toEqual({ user: null });
  });

  it('is offered the active Facilities, with their codes as text', async () => {
    const response = await (await newPerson()).get('/api/registration');

    const body = await response.json();
    expect(body).toEqual({
      registration: {
        facilities: [
          { hoscode: '00588', hosname: 'สสอ. จำลอง' },
          { hoscode: '06422', hosname: 'รพ.สต. จำลอง' },
        ],
      },
    });
    expect(registrationAnswerSchema.safeParse(body).success).toBe(true);
  });

  it('is told to wait for approval when they sign in again', async () => {
    await register(await newPerson(), '06422');

    expect(locationOf(await signIn(browser())).href).toBe(`${ORIGIN}/pending`);
  });

  it('is signed in once the account is approved, as a User of the chosen Facility', async () => {
    await register(await newPerson(), '06422');
    await env.DB.prepare("UPDATE users SET status = 'approved'").run();
    const tab = await newPerson();

    expect((await sessionOf(tab)).body).toMatchObject({
      user: { email: 'nurse@example.test', role: 'user', hoscode: '06422' },
    });
  });

  it('is written to the Audit Log once, with the IP address and User-Agent the Worker saw', async () => {
    await register(await newPerson('203.0.113.7'), '06422');

    const [user] = await users();
    expect(await auditLog()).toEqual([
      {
        user_id: user!.id,
        email: 'nurse@example.test',
        action: 'create_user',
        ip_address: '203.0.113.7',
        user_agent: 'Synthetic Browser/1.0',
      },
    ]);
  });

  it('cannot say who they are or what they may do: only the Facility is read (Issue #72)', async () => {
    const superadmin = await givenUser({ role: 'superadmin' });
    const tab = await newPerson();

    await tab.post('/api/registration', {
      id: superadmin.id,
      google_id: superadmin.google_id,
      email: superadmin.email,
      name: 'Forged',
      hoscode: '06422',
      role: 'superadmin',
      status: 'approved',
      created_at: '2020-01-01T00:00:00.000Z',
    });

    const [first, second, ...others] = await users();
    expect(others).toEqual([]);
    expect(first).toMatchObject(superadmin);
    expect(second).toMatchObject({
      google_id: 'synthetic-new-sub',
      email: 'nurse@example.test',
      name: 'ข้อมูลจำลอง',
      role: 'user',
      status: 'pending',
    });
    expect(second!.id).not.toBe(superadmin.id);
    expect(second!.created_at).not.toBe('2020-01-01T00:00:00.000Z');
  });

  it('keeps the name exactly as Google reports it', async () => {
    google.profile = { ...NURSE, name: '=HYPERLINK("http://evil.example.test","x")' };
    await register(await newPerson(), '06422');
    expect(await users()).toMatchObject([{ name: '=HYPERLINK("http://evil.example.test","x")' }]);
  });
});

describe('between Google and the Facility', () => {
  it('abandoning it creates no account and no Audit Log event', async () => {
    await newPerson();

    expect(await users()).toEqual([]);
    expect(await auditLog()).toEqual([]);
  });

  it('is held for 10 minutes', async () => {
    const tab = await newPerson();
    const signedInAt = Date.now();

    vi.useFakeTimers({ now: signedInAt + 10 * 60 * 1000 - 5000 });
    expect(await registrationOf(tab)).not.toBeNull();
    vi.setSystemTime(signedInAt + 10 * 60 * 1000);
    expect(await registrationOf(tab)).toBeNull();
    await expectRefused(await register(tab, '06422'), 409, 'REGISTRATION_ENDED');
  });

  it('is forgotten by the server when anyone signs in after that time', async () => {
    await newPerson();
    await givenUser();
    google.profile = { ...NURSE, sub: 'synthetic-sub-1' };

    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000 });
    await signIn(browser());

    expect(await held()).toEqual([]);
  });

  it('is known to the browser only by an id that page scripts cannot read and D1 does not hold', async () => {
    const tab = browser();
    const response = await signIn(tab);

    const cookie = response.headers
      .getSetCookie()
      .findLast((value) => value.startsWith('__Host-epi_registration='))!;
    expect(cookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=600',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
    const stored = JSON.stringify(await held());
    expect(stored).toContain('synthetic-new-sub');
    expect(stored).not.toContain(tab.cookies.get('__Host-epi_registration'));
    expect(stored).not.toContain(ACCESS_TOKEN);
  });

  it('is held once for a Google account, however often it signs in', async () => {
    await newPerson();
    const latest = await newPerson();

    expect(await held()).toHaveLength(1);
    expect((await register(latest, '06422')).status).toBe(204);
  });

  it('ends for this browser when someone else signs in with it', async () => {
    const tab = await newPerson();
    await givenUser();
    google.profile = { ...NURSE, sub: 'synthetic-sub-1' };

    await signIn(tab);

    expect(await registrationOf(tab)).toBeNull();
  });
});

describe('a registration that is refused', () => {
  it('has no sign-in with Google behind it', async () => {
    const stranger = browser();
    stranger.cookies.set('__Host-epi_registration', 'never-issued');

    for (const tab of [browser(), stranger]) {
      expect(await registrationOf(tab)).toBeNull();
      await expectRefused(await register(tab, '06422'), 409, 'REGISTRATION_ENDED');
    }
  });

  it.each(['approved', 'pending', 'rejected'])(
    'belongs to a Google account that is %s already: it is offered no Facility',
    async (status) => {
      await givenUser({ google_id: 'synthetic-new-sub', status });
      const tab = await newPerson();

      expect(await registrationOf(tab)).toBeNull();
      expect((await register(tab, '00588')).status).toBe(409);
      expect(await users()).toMatchObject([{ hoscode: '06422', status }]);
    },
  );

  it('is sent a second time', async () => {
    const tab = await newPerson();
    const cookie = tab.cookies.get('__Host-epi_registration')!;
    await register(tab, '06422');
    expect(tab.cookies.has('__Host-epi_registration')).toBe(false);

    tab.cookies.set('__Host-epi_registration', cookie);
    expect((await register(tab, '00588')).status).toBe(409);

    expect(await users()).toMatchObject([{ hoscode: '06422' }]);
    expect(await auditLog()).toHaveLength(1);
  });

  it('is sent twice at the same moment: one account, one Audit Log event', async () => {
    const tab = await newPerson();

    const answers = await Promise.all([register(tab, '06422'), register(tab, '00588')]);

    expect(answers.map(({ status }) => status).sort()).toEqual([204, 409]);
    expect(await users()).toHaveLength(1);
    expect(await auditLog()).toHaveLength(1);
  });

  it('could not be written completely: nothing is kept, and the person can try again', async () => {
    const tab = await newPerson();
    await env.DB.prepare(
      `CREATE TRIGGER synthetic_failure BEFORE INSERT ON audit_logs
       BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`,
    ).run();
    try {
      await expectRefused(await register(tab, '06422'), 500, 'INTERNAL');
    } finally {
      await env.DB.prepare('DROP TRIGGER synthetic_failure').run();
    }

    expect((await register(tab, '06422')).status).toBe(204);
  });

  it('is for an account that was created in the meantime', async () => {
    const tab = await newPerson();
    await givenUser({ google_id: 'synthetic-new-sub', status: 'rejected' });

    await expectRefused(await register(tab, '00588'), 409, 'ALREADY_REGISTERED', 1);

    expect(await users()).toMatchObject([{ hoscode: '06422', status: 'rejected' }]);
  });

  it.each([
    ['06499'], // not active
    ['99999'],
    ['6422'], // the leading zero is part of the code
    [' 06422'],
    [''],
    [undefined],
    [null],
    [6422],
    [['06422']],
  ])('names no active Facility: %j', async (hoscode) => {
    const tab = await newPerson();

    await expectRefused(await register(tab, hoscode), 400, 'UNKNOWN_FACILITY');

    // The person can still choose another one
    expect((await register(tab, '06422')).status).toBe(204);
  });

  it('is not JSON', async () => {
    const response = await (await newPerson()).post('/api/registration', 'hoscode=06422');
    await expectRefused(response, 400, 'UNKNOWN_FACILITY');
  });

  it('comes from another site', async () => {
    const tab = await newPerson();
    const response = await tab.post(
      '/api/registration',
      { hoscode: '06422' },
      'https://evil.example.test',
    );
    await expectRefused(response, 403, 'WRONG_ORIGIN');
  });
});
