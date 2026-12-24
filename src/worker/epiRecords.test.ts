/** Issue #245 — Individual EPI Records over HTTP. All data is synthetic. */
import { beforeEach, describe, expect, it } from 'vitest';
import { givenSession, givenUser } from './test/accounts';
import {
  answerTo,
  givenImportEvent,
  givenRecord,
  pidsSeenBy,
  resetRecords,
} from './test/epiRecords';
import { browser, signedInAs } from './test/signIn';
import { codeOf } from './test/vaccineRules';

beforeEach(resetRecords);

describe('GET /api/epi-records/:fiscalYear/:ageGroup', () => {
  it('answers a record with every identifier and date as the text that was stored', async () => {
    await givenRecord();

    const response = await (await signedInAs({})).get('/api/epi-records/2570/1yr');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      records: [
        {
          hoscode: '06422',
          pid: '0001',
          cid: '000000*******',
          sex: '1',
          birth: '2025-11-20',
          check_vhid: '00420601',
          fields: {
            hosname: 'รพ.สต. จำลอง',
            name: 'เด็ก',
            lname: 'จำลอง',
            bcg_date: '2025-11-20',
            bcg_hospcode: '00588',
          },
        },
      ],
      as_of: null,
    });
  });

  it('answers only the Active Records of that Fiscal Year and Age Group, in the order they were added', async () => {
    await givenRecord({ pid: '9' });
    await givenRecord({ pid: '2', fiscal_year: 2569 });
    await givenRecord({ pid: '3', age_group: '2yr' });
    await givenRecord({ pid: '4', is_active: 0 });
    await givenRecord({ pid: '5', is_active: 0, deactivated_by_batch: 'batch-2' });
    await givenRecord({ pid: '1' });
    const tab = await signedInAs({});

    expect(await pidsSeenBy(tab, '2570/1yr')).toEqual(['9', '1']);
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(['2']);
    expect(await pidsSeenBy(tab, '2570/2yr')).toEqual(['3']);
    expect(await pidsSeenBy(tab, '2570/5yr')).toEqual([]);
  });
});

describe('who sees which records', () => {
  beforeEach(async () => {
    await givenRecord({ pid: '1', hoscode: '06422' });
    await givenRecord({ pid: '2', hoscode: '06423' });
  });

  it.each([
    ['a user', { role: 'user', hoscode: '06422' }],
    ['a User whose stored Role is not a Role', { role: 'Admin', hoscode: '06422' }],
  ])('%s sees their own Facility, whatever the request asks for', async (_who, account) => {
    const tab = await signedInAs(account);
    expect(await pidsSeenBy(tab, '2570/1yr')).toEqual(['1']);
    expect(await pidsSeenBy(tab, '2570/1yr?hoscode=00588')).toEqual(['1']);
    expect(await pidsSeenBy(tab, '2570/1yr?hoscode=06423')).toEqual(['1']);
  });

  it.each([
    ['a user of the District Office', { role: 'user', hoscode: '00588' }],
    ['an admin of a Facility', { role: 'admin', hoscode: '06422' }],
    ['a superadmin of a Facility', { role: 'superadmin', hoscode: '06422' }],
  ])('%s sees the district, or the one Facility the request asks for', async (_who, account) => {
    const tab = await signedInAs(account);
    expect(await pidsSeenBy(tab, '2570/1yr')).toEqual(['1', '2']);
    expect(await pidsSeenBy(tab, '2570/1yr?hoscode=00588')).toEqual(['1', '2']);
    expect(await pidsSeenBy(tab, '2570/1yr?hoscode=06423')).toEqual(['2']);
    expect(await pidsSeenBy(tab, '2570/1yr?hoscode=6423')).toEqual([]);
  });

  it('a user without a Facility is refused and keeps their Session', async () => {
    const tab = await signedInAs({ hoscode: '' });
    const response = await tab.get('/api/epi-records/2570/1yr');
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe('NO_FACILITY');
    expect((await tab.get('/api/facilities')).status).toBe(200);
  });

  it('a visitor who is not signed in is refused', async () => {
    expect((await browser().get('/api/epi-records/2570/1yr')).status).toBe(401);
  });

  it('a Session that has expired is refused', async () => {
    const { id } = await givenUser();
    const [name, value] = (await givenSession(id, { expiresInMs: -1 })).split('=');
    const tab = browser();
    tab.cookies.set(name!, value!);
    expect((await tab.get('/api/epi-records/2570/1yr')).status).toBe(401);
  });

  it.each(['2027/1yr', '2570/4yr', 'abcd/1yr'])('%s is no address', async (path) => {
    const response = await (await signedInAs({})).get(`/api/epi-records/${path}`);
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_EPI_RECORDS_REQUEST');
  });
});

describe('the As-of Date', () => {
  const scope = { age_group: '1yr', fiscal_year: 2570 };

  it('is the time of the latest cleanup_epi_data event of that Fiscal Year and Age Group', async () => {
    await givenImportEvent('2026-10-03T02:00:00.000Z', scope);
    // Migrated events may be stored out of time order (ADR-0012)
    await givenImportEvent('2026-10-01T02:00:00.000Z', scope);
    await givenImportEvent('2026-10-04T02:00:00.000Z', { ...scope, age_group: '2yr' });
    await givenImportEvent('2026-10-05T02:00:00.000Z', { ...scope, fiscal_year: 2569 });
    await givenImportEvent('2026-10-06T02:00:00.000Z', scope, 'undo_epi_import');
    await givenImportEvent('2026-10-07T02:00:00.000Z', { age_group: null, fiscal_year: null });
    const tab = await signedInAs({});

    expect((await answerTo(tab, '2570/1yr')).as_of).toBe('2026-10-03T02:00:00.000Z');
    expect((await answerTo(tab, '2570/2yr')).as_of).toBe('2026-10-04T02:00:00.000Z');
    expect((await answerTo(tab, '2569/1yr')).as_of).toBe('2026-10-05T02:00:00.000Z');
  });

  it('is unknown before the first Import, not made up', async () => {
    await givenRecord();
    expect((await answerTo(await signedInAs({}))).as_of).toBeNull();
  });

  it('is told to every Role, without who imported', async () => {
    await givenImportEvent('2026-10-03T02:00:00.000Z', scope);
    const response = await (await signedInAs({ role: 'user' })).get('/api/epi-records/2570/1yr');
    expect(await response.json()).toEqual({ records: [], as_of: '2026-10-03T02:00:00.000Z' });
  });
});

describe('what can be stored as an Individual EPI Record', () => {
  it.each([
    ['a Facility Code that lost its leading zero', { hoscode: '6422' }],
    ['a Fiscal Year of the Gregorian calendar', { fiscal_year: 2027 }],
    ['an unknown Age Group', { age_group: '4yr' }],
    ['a birth date that is no calendar date', { birth: '2025-02-30' }],
    ['a birth date that is a timestamp', { birth: '2025-11-19T17:00:00.000Z' }],
    ['no birth date', { birth: '' }],
    ['fields that are no JSON object', { fields: '[]' }],
    ['a state that is neither active nor inactive', { is_active: 2 }],
    ['an Active Record that a Batch deactivated', { deactivated_by_batch: 'batch-2' }],
    ['a masked CID as the only identifier', { pid: '' }],
    ['no identifier', { pid: '', cid: '' }],
  ])('not %s', async (_what, overrides) => {
    await expect(givenRecord(overrides)).rejects.toThrow();
  });

  it('not the same person twice in one Fiscal Year and Age Group, even when one is inactive', async () => {
    await givenRecord();
    await expect(givenRecord()).rejects.toThrow();
    await expect(givenRecord({ is_active: 0 })).rejects.toThrow();
    // The PID identifies the person, so another CID makes no other record
    await expect(givenRecord({ cid: '0000000000001' })).rejects.toThrow();

    await givenRecord({ pid: '', cid: '0000000000001' });
    await expect(givenRecord({ pid: '', cid: '0000000000001' })).rejects.toThrow();
  });

  it('people who share a masked CID, and records that differ in any part of the Record Identity', async () => {
    await givenRecord();
    const others = [
      { pid: '1' },
      { hoscode: '06423' },
      { sex: '2' },
      { birth: '2025-11-21' },
      { check_vhid: '420601' },
      { pid: '', cid: '0000000000001' },
      { pid: '', cid: '0000000000002' },
    ];
    for (const other of others) await givenRecord(other);

    const tab = await signedInAs({ hoscode: '00588' });
    expect(await pidsSeenBy(tab)).toHaveLength(1 + others.length);
  });
});
