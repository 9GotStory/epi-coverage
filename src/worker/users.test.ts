/**
 * Issue #241 — administrators list and change Users over HTTP, by the rules of ADR-0013. The behaviours
 * are those of `backend/tests/auth-update-user-status.test.cjs`. All data is synthetic.
 */
import { usersAnswerSchema } from '@shared/users';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { givenFacilities, givenUser, resetAccounts, type SyntheticUser } from './test/accounts';
import { auditLog, browser, signedInAs, type Browser } from './test/signIn';

const ADMIN = {
  id: 'U-admin',
  google_id: 'synthetic-sub-admin',
  email: 'admin@example.test',
  hoscode: '00588',
  role: 'admin',
};
const SUPERADMIN = {
  id: 'U-superadmin',
  google_id: 'synthetic-sub-superadmin',
  email: 'superadmin@example.test',
  hoscode: '00588',
  role: 'superadmin',
};

/** The User whose row is changed. */
const givenTarget = (overrides: Partial<SyntheticUser> = {}) =>
  givenUser({
    id: 'U-target',
    google_id: 'synthetic-sub-target',
    email: 'target@example.test',
    status: 'pending',
    ...overrides,
  });

/** The stored row of the User with this id, as an administrator reads it. */
async function rowOf(tab: Browser, id = 'U-target') {
  const { users } = usersAnswerSchema.parse(await (await tab.get('/api/users')).json());
  return users.find((user) => user.id === id);
}

beforeEach(resetAccounts);
afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/users', () => {
  it.each([ADMIN, SUPERADMIN])(
    'lists every User to $role, stored values as they are',
    async (caller) => {
      await givenTarget({ role: 'Admin', status: 'Approved' });
      const tab = await signedInAs(caller);

      const response = await tab.get('/api/users');

      expect(response.status).toBe(200);
      const body = usersAnswerSchema.parse(await response.json());
      expect(body.users).toHaveLength(2);
      expect(body.users).toContainEqual({
        id: 'U-target',
        email: 'target@example.test',
        name: 'ผู้ทดสอบ จำลอง',
        hoscode: '06422',
        role: 'Admin',
        status: 'Approved',
      });
    },
  );

  it('does not tell the browser who a User is at Google', async () => {
    const tab = await signedInAs(ADMIN);

    expect(await (await tab.get('/api/users')).text()).not.toContain('synthetic-sub');
  });

  it.each(['user', 'Superadmin', ''])(
    'is refused to the Role %j, who stays signed in',
    async (role) => {
      const tab = await signedInAs({ ...ADMIN, role });

      const response = await tab.get('/api/users');

      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
      expect((await tab.get('/api/session')).status).toBe(200);
    },
  );

  it('answers 401 without a Session: the page that asks knew a User', async () => {
    const response = await browser().get('/api/users');

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'SESSION_ENDED' } });
  });
});

describe('PATCH /api/users/:id', () => {
  it('approves a pending User, and records who did it, from where', async () => {
    await givenTarget();
    const tab = await signedInAs(ADMIN, '198.51.100.7');

    const response = await tab.patch('/api/users/U-target', { status: 'approved' });

    expect(response.status).toBe(204);
    expect(await rowOf(tab)).toMatchObject({ status: 'approved', role: 'user', hoscode: '06422' });
    expect(await auditLog()).toEqual([
      {
        user_id: 'U-admin',
        email: 'admin@example.test',
        action: 'update_user_status',
        ip_address: '198.51.100.7',
        user_agent: 'Synthetic Browser/1.0',
      },
    ]);
  });

  it('a superadmin sets every Approval Status and Role, each with one event', async () => {
    await givenTarget();
    const tab = await signedInAs(SUPERADMIN);
    let events = 0;

    for (const status of ['pending', 'approved', 'rejected']) {
      for (const role of ['user', 'admin', 'superadmin']) {
        const response = await tab.patch('/api/users/U-target', { status, role });

        expect(response.status).toBe(204);
        expect(await rowOf(tab)).toMatchObject({ status, role });
        expect(await auditLog()).toHaveLength(++events);
      }
    }
  });
});

describe('PATCH /api/users/:id changes only what is said', () => {
  it.each([undefined, null, ''])('%j leaves a field as it is (Issue #162)', async (absent) => {
    await givenTarget({ role: 'user', status: 'approved' });
    await givenFacilities();
    const tab = await signedInAs(SUPERADMIN);

    await tab.patch('/api/users/U-target', { status: absent, role: 'admin', hoscode: absent });
    expect(await rowOf(tab)).toMatchObject({ status: 'approved', role: 'admin', hoscode: '06422' });

    await tab.patch('/api/users/U-target', { status: 'rejected', role: absent });
    expect(await rowOf(tab)).toMatchObject({ status: 'rejected', role: 'admin', hoscode: '06422' });
  });

  it.each(['Approved', 'admin', ''])(
    'a promotion keeps the stored status %j, which is no Approval Status (Issue #179)',
    async (status) => {
      await givenTarget({ status });
      const tab = await signedInAs(SUPERADMIN);

      expect((await tab.patch('/api/users/U-target', { role: 'admin' })).status).toBe(204);

      expect(await rowOf(tab)).toMatchObject({ status, role: 'admin' });
    },
  );

  it('a request that says nothing changes nothing and records nothing', async () => {
    await givenTarget();
    const tab = await signedInAs(ADMIN);
    const before = await rowOf(tab);

    expect((await tab.patch('/api/users/U-target', {})).status).toBe(204);

    expect(await rowOf(tab)).toEqual(before);
    expect(await auditLog()).toEqual([]);
  });

  it('moves a User to another Facility, with the leading zeroes of its code', async () => {
    await givenTarget();
    await givenFacilities();
    const tab = await signedInAs(ADMIN);

    const response = await tab.patch('/api/users/U-target', { hoscode: '00588' });

    expect(response.status).toBe(204);
    expect(await rowOf(tab)).toMatchObject({ hoscode: '00588', status: 'pending' });
    expect(await auditLog()).toMatchObject([
      { user_id: 'U-admin', email: 'admin@example.test', action: 'update_user_facility' },
    ]);
  });

  it('a superadmin moves an admin too (Issue #166)', async () => {
    await givenTarget({ role: 'admin', status: 'approved' });
    await givenFacilities();
    const tab = await signedInAs(SUPERADMIN);

    await tab.patch('/api/users/U-target', { hoscode: '00588' });

    expect(await rowOf(tab)).toMatchObject({ hoscode: '00588', role: 'admin' });
  });

  it.each([
    ['user', 'admin'],
    ['admin', 'user'],
    ['user', 'superadmin'],
    ['superadmin', 'admin'],
  ])('a superadmin moves a Role from %s to %s (Issue #166)', async (from, to) => {
    await givenTarget({ role: from, status: 'approved' });
    const tab = await signedInAs(SUPERADMIN);

    expect((await tab.patch('/api/users/U-target', { role: to })).status).toBe(204);

    expect(await rowOf(tab)).toMatchObject({ role: to, status: 'approved' });
    expect(await auditLog()).toHaveLength(1);
  });

  it('a superadmin demotes and rejects another superadmin (Issue #166)', async () => {
    await givenTarget({ role: 'superadmin', status: 'approved' });
    const tab = await signedInAs(SUPERADMIN);

    await tab.patch('/api/users/U-target', { role: 'admin' });
    await tab.patch('/api/users/U-target', { status: 'rejected' });

    expect(await rowOf(tab)).toMatchObject({ role: 'admin', status: 'rejected' });
  });
});

describe('a User whose approval is withdrawn', () => {
  it.each([{ status: 'rejected' }, { status: 'pending' }])(
    'gets a Session End on the next request: %j',
    async (change) => {
      const target = await signedInAs({ id: 'U-target', google_id: 'synthetic-sub-target' });
      const tab = await signedInAs(ADMIN);
      expect((await target.get('/api/session')).status).toBe(200);

      await tab.patch('/api/users/U-target', change);

      expect((await target.get('/api/session')).status).toBe(401);
    },
  );
});

describe('two changes at once', () => {
  it('two superadmins who reject each other never both succeed (ADR-0013)', async () => {
    const one = await signedInAs(SUPERADMIN);
    const other = await signedInAs({
      ...SUPERADMIN,
      id: 'U-other',
      google_id: 'synthetic-sub-other',
    });

    const responses = await Promise.all([
      one.patch('/api/users/U-other', { status: 'rejected' }),
      other.patch(`/api/users/${SUPERADMIN.id}`, { status: 'rejected' }),
    ]);

    expect(responses.filter(({ status }) => status === 204)).toHaveLength(1);
    expect(await auditLog()).toHaveLength(1);
    const sessions = await Promise.all([one.get('/api/session'), other.get('/api/session')]);
    expect(sessions.filter(({ status }) => status === 200)).toHaveLength(1);
  });

  it('a change that fails half-way keeps nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await givenTarget();
    const tab = await signedInAs(ADMIN);
    await env.DB.exec(
      "CREATE TRIGGER synthetic_failure BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'synthetic'); END",
    );
    try {
      expect((await tab.patch('/api/users/U-target', { status: 'approved' })).status).toBe(500);
    } finally {
      await env.DB.exec('DROP TRIGGER synthetic_failure');
    }

    expect(await rowOf(tab)).toMatchObject({ status: 'pending' });
    expect(await auditLog()).toEqual([]);
  });
});

/** A refused request is refused whole: the row is as it was and the Audit Log says nothing. */
async function expectRefused(
  tab: Browser,
  { id = 'U-target', change }: { id?: string; change: unknown },
  refusal: { status: number; code: string; message?: RegExp },
) {
  const before = await rowOf(tab, id);

  const response = await tab.patch(`/api/users/${id}`, change);

  expect(response.status).toBe(refusal.status);
  const { error } = (await response.json()) as { error: { code: string; message: string } };
  expect(error.code).toBe(refusal.code);
  if (refusal.message) expect(error.message).toMatch(refusal.message);
  expect(await rowOf(tab, id)).toEqual(before);
  expect(await auditLog()).toEqual([]);
}

describe('PATCH /api/users/:id refuses the whole request', () => {
  it.each([
    ['status', 'Approved'],
    ['status', ' approved'],
    ['status', 'APPROVED'],
    ['status', 'approved '],
    ['status', true],
    ['status', 1],
    ['status', false],
    ['status', 0],
    ['role', 'super-admin'],
    ['role', 'Admin'],
    ['role', 'admin '],
    ['role', 'super admin'],
    ['role', true],
    ['role', 1],
    ['role', false],
    ['role', 0],
  ])('when %s is %j, which is not made to fit (Issue #162)', async (field, value) => {
    await givenTarget();
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(
      tab,
      { change: { [field]: value } },
      { status: 400, code: 'INVALID_CHANGE', message: new RegExp(field) },
    );
  });

  it.each([
    { status: 'approved', role: 'super-admin' },
    { status: 'Approved', role: 'admin' },
  ])('when only one of the fields is valid: %j (Issue #162)', async (change) => {
    await givenTarget();
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(tab, { change }, { status: 400, code: 'INVALID_CHANGE' });
  });

  it('when it sends back a stored status that is no Approval Status (Issue #162)', async () => {
    await givenTarget({ status: 'Approved' });
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(
      tab,
      { change: { status: 'Approved', role: 'admin' } },
      { status: 400, code: 'INVALID_CHANGE', message: /status/ },
    );
  });

  it.each(['not json', '[]', 'null', '"approved"'])('when the body is %s', async (change) => {
    await givenTarget();
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(tab, { change }, { status: 400, code: 'INVALID_CHANGE' });
  });

  it.each([
    ['unknown', '99999'],
    ['without its leading zero', '6422'],
    ['not in use', '06499'],
  ])('when the Facility is %s: %j', async (_what, hoscode) => {
    await givenTarget();
    await givenFacilities();
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(
      tab,
      { change: { status: 'approved', hoscode } },
      { status: 400, code: 'UNKNOWN_FACILITY' },
    );
  });

  it('when the Facility Code is a number', async () => {
    await givenTarget();
    await givenFacilities();
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(tab, { change: { hoscode: 588 } }, { status: 400, code: 'INVALID_CHANGE' });
  });

  it('when nobody has this id', async () => {
    const tab = await signedInAs(SUPERADMIN);

    await expectRefused(
      tab,
      { id: 'U-unknown', change: { status: 'approved' } },
      { status: 404, code: 'USER_NOT_FOUND' },
    );
    await expectRefused(
      tab,
      { id: 'U-unknown', change: { status: 'Approved' } },
      { status: 400, code: 'INVALID_CHANGE' },
    );
  });

  it.each([
    { role: 'admin' },
    { status: 'approved', role: 'admin' },
    { role: 'superadmin' },
    { status: 'approved', role: 'user' },
  ])('when an admin says a Role, even the present one: %j (Issue #166)', async (change) => {
    await givenTarget();
    const tab = await signedInAs(ADMIN);

    await expectRefused(tab, { change }, { status: 403, code: 'ROLE_NEEDS_SUPERADMIN' });
  });

  it.each([
    { caller: ADMIN, change: { status: 'rejected' } },
    { caller: SUPERADMIN, change: { status: 'rejected' } },
    { caller: SUPERADMIN, change: { role: 'admin' } },
    { caller: ADMIN, change: { hoscode: '06422' } },
    { caller: SUPERADMIN, change: { hoscode: '06422' } },
  ])(
    'when $caller.role changes their own row: $change (Issue #166)',
    async ({ caller, change }) => {
      await givenFacilities();
      const tab = await signedInAs(caller);

      await expectRefused(tab, { id: caller.id, change }, { status: 403, code: 'OWN_ACCOUNT' });
    },
  );

  it.each(['admin', 'superadmin', 'Admin', ''])(
    'when an admin changes a row whose Role is %j (Issue #166)',
    async (role) => {
      await givenTarget({ role, status: 'approved' });
      await givenFacilities();
      const tab = await signedInAs(ADMIN);

      for (const change of [{ status: 'rejected' }, { hoscode: '00588' }]) {
        await expectRefused(tab, { change }, { status: 403, code: 'SUPERADMIN_ONLY' });
      }
    },
  );

  it.each(['user', 'Superadmin', ''])('when the caller has the Role %j', async (role) => {
    await givenTarget();
    const tab = await signedInAs({ ...ADMIN, role });

    for (const change of [{ status: 'approved' }, { role: 'admin' }]) {
      expect((await tab.patch('/api/users/U-target', change)).status).toBe(403);
    }

    expect(await auditLog()).toEqual([]);
    expect(await rowOf(await signedInAs(SUPERADMIN))).toMatchObject({
      status: 'pending',
      role: 'user',
    });
  });

  it('when it does not come from a page of this app', async () => {
    await givenTarget();
    const tab = await signedInAs(SUPERADMIN);

    const response = await tab.patch(
      '/api/users/U-target',
      { status: 'approved' },
      'https://other.epi.example.test',
    );

    expect(response.status).toBe(403);
    expect(await rowOf(tab)).toMatchObject({ status: 'pending' });
  });
});
