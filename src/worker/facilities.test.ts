/** Issues #241 and #242 — listing, adding and editing Facilities over HTTP. All data is synthetic. */
import { apiErrorSchema } from '@shared/apiError';
import { auditLogAnswerSchema } from '@shared/auditLog';
import { facilitiesAnswerSchema } from '@shared/facilities';
import { beforeEach, describe, expect, it } from 'vitest';
import { givenFacilities, resetAccounts } from './test/accounts';
import { type Browser, browser, signedInAs } from './test/signIn';

beforeEach(resetAccounts);

const facilitiesSeenBy = async (tab: Browser) =>
  facilitiesAnswerSchema.parse(await (await tab.get('/api/facilities')).json()).facilities;

/** The Audit Log as an administrator reads it, oldest first and without the sign-ins. */
const eventsSeenBy = async (tab: Browser) =>
  auditLogAnswerSchema
    .parse(await (await tab.get('/api/audit-log')).json())
    .events.map(({ email, action, details }) => ({ email, action, details }))
    .reverse();

const codeOf = async (response: Response) => apiErrorSchema.parse(await response.json()).error.code;

describe('GET /api/facilities', () => {
  it('lists every Facility to any signed-in User, codes as text and whether it is in use', async () => {
    await givenFacilities();
    const tab = await signedInAs({ role: 'user' });

    const response = await tab.get('/api/facilities');

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      facilities: [
        { hoscode: '00588', hosname: 'สสอ. จำลอง', is_active: true },
        { hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: true },
        { hoscode: '06499', hosname: 'รพ.สต. ปิดแล้ว', is_active: false },
      ],
    });
    expect(facilitiesAnswerSchema.safeParse(body).success).toBe(true);
  });

  it('answers 401 without a Session', async () => {
    expect((await browser().get('/api/facilities')).status).toBe(401);
  });
});

describe('PUT /api/facilities/:hoscode', () => {
  it.each(['admin', 'superadmin'])(
    'lets an %s add a Facility, in use from then on',
    async (role) => {
      const tab = await signedInAs({ role, email: 'boss@example.test' });

      const response = await tab.put('/api/facilities/06422', { hosname: ' รพ.สต. จำลอง ' });

      expect(response.status).toBe(204);
      expect(await facilitiesSeenBy(tab)).toEqual([
        { hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: true },
      ]);
      expect(await eventsSeenBy(tab)).toEqual([
        {
          email: 'boss@example.test',
          action: 'add_facility',
          details: 'Added facility 06422 - รพ.สต. จำลอง',
        },
      ]);
    },
  );

  it('keeps every leading zero, the District Office Facility Code included', async () => {
    const tab = await signedInAs({ role: 'admin' });

    await tab.put('/api/facilities/00588', { hosname: 'สสอ. จำลอง' });
    await tab.put('/api/facilities/00001', { hosname: 'รพ.สต. จำลอง' });

    expect((await facilitiesSeenBy(tab)).map(({ hoscode }) => hoscode)).toEqual(['00001', '00588']);
  });

  it('renames a Facility that exists and puts it in use, as the same dialog does today', async () => {
    await givenFacilities();
    const tab = await signedInAs({ role: 'admin', email: 'boss@example.test' });

    const response = await tab.put('/api/facilities/06499', { hosname: 'รพ.สต. เปิดใหม่' });

    expect(response.status).toBe(204);
    const seen = await facilitiesSeenBy(tab);
    expect(seen).toHaveLength(3);
    expect(seen).toContainEqual({ hoscode: '06499', hosname: 'รพ.สต. เปิดใหม่', is_active: true });
    expect(await eventsSeenBy(tab)).toEqual([
      {
        email: 'boss@example.test',
        action: 'update_facility',
        details: 'Updated facility 06499 - รพ.สต. เปิดใหม่ (Active: true)',
      },
    ]);
  });

  it.each([
    ['a code that lost its leading zero', '6422', { hosname: 'รพ.สต. จำลอง' }],
    ['a code with a letter', '0642x', { hosname: 'รพ.สต. จำลอง' }],
    ['no name', '06422', {}],
    ['a blank name', '06422', { hosname: '  ' }],
    ['a name that is no text', '06422', { hosname: 6422 }],
    ['a body that is no JSON', '06422', 'not json'],
  ])('refuses %s and writes nothing', async (_what, hoscode, body) => {
    const tab = await signedInAs({ role: 'admin' });

    const response = await tab.put(`/api/facilities/${hoscode}`, body);

    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_FACILITY');
    expect(await facilitiesSeenBy(tab)).toEqual([]);
    expect(await eventsSeenBy(tab)).toEqual([]);
  });
});

describe('PATCH /api/facilities/:hoscode', () => {
  it.each([
    ['06422', 'รพ.สต. จำลอง', false],
    ['06499', 'รพ.สต. ปิดแล้ว', true],
  ])('switches %s without touching its name', async (hoscode, hosname, is_active) => {
    await givenFacilities();
    const tab = await signedInAs({ role: 'admin', email: 'boss@example.test' });

    const response = await tab.patch(`/api/facilities/${hoscode}`, { is_active });

    expect(response.status).toBe(204);
    const seen = await facilitiesSeenBy(tab);
    expect(seen).toHaveLength(3);
    expect(seen).toContainEqual({ hoscode, hosname, is_active });
    expect(await eventsSeenBy(tab)).toEqual([
      {
        email: 'boss@example.test',
        action: 'update_facility',
        details: `Updated facility ${hoscode} - ${hosname} (Active: ${is_active})`,
      },
    ]);
  });

  it('answers 404 for a code that no Facility has, also when only its zeroes are missing', async () => {
    await givenFacilities();
    const tab = await signedInAs({ role: 'admin' });

    const response = await tab.patch('/api/facilities/6422', { is_active: false });

    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe('FACILITY_NOT_FOUND');
    expect(await eventsSeenBy(tab)).toEqual([]);
  });

  it.each([{}, { is_active: 'false' }, { is_active: 0 }, 'not json'])(
    'refuses %j and writes nothing',
    async (body) => {
      await givenFacilities();
      const tab = await signedInAs({ role: 'admin' });
      const before = await facilitiesSeenBy(tab);

      const response = await tab.patch('/api/facilities/06422', body);

      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe('INVALID_FACILITY');
      expect(await facilitiesSeenBy(tab)).toEqual(before);
      expect(await eventsSeenBy(tab)).toEqual([]);
    },
  );
});

describe('who may change a Facility', () => {
  const add = (tab: Browser, origin?: string) =>
    tab.put('/api/facilities/00001', { hosname: 'รพ.สต. จำลอง' }, origin);
  const switchOff = (tab: Browser, origin?: string) =>
    tab.patch('/api/facilities/06422', { is_active: false }, origin);

  it.each([
    ['add', add],
    ['switch off', switchOff],
  ])('nobody but an administrator may %s one', async (_what, change) => {
    await givenFacilities();
    const admin = await signedInAs({ role: 'admin' });
    const before = await facilitiesSeenBy(admin);
    const staff = await signedInAs({ id: 'U-2', google_id: 'synthetic-sub-2', role: 'user' });
    // A stored value that is no Role grants nothing (CONTEXT.md §35)
    const noRole = await signedInAs({ id: 'U-3', google_id: 'synthetic-sub-3', role: 'Admin' });

    expect((await change(staff)).status).toBe(403);
    expect((await change(noRole)).status).toBe(403);
    expect((await change(browser())).status).toBe(401);
    expect((await change(admin, 'https://other.example.test')).status).toBe(403);

    expect(await facilitiesSeenBy(admin)).toEqual(before);
    expect(await eventsSeenBy(admin)).toEqual([]);
  });
});
