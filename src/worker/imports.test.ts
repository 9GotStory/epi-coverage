/**
 * Issue #247 — Import over HTTP: Preflight, confirmation and the history of Batches. All data is synthetic.
 *
 * Carries over the behaviour of backend/tests/hdc-import.test.cjs. Its tests of chunks, receipts, the
 * Finalize step and audit repair have no counterpart: what they protected is that a Batch is written once,
 * as a whole and with one event, and that is asserted here.
 */
import { apiErrorSchema } from '@shared/apiError';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { givenSession } from './test/accounts';
import { answerTo, givenRecord, pidsSeenBy, resetRecords } from './test/epiRecords';
import {
  child,
  children,
  everythingStored,
  historyOf,
  importer,
  importFile,
  jsonFile,
  preflight,
  sendConfirmation,
  sendPreflight,
  workbookFile,
} from './test/imports';
import { type Browser, browser, signedInAs } from './test/signIn';
import { codeOf, eventsSeenBy } from './test/vaccineRules';

beforeEach(resetRecords);
afterEach(() => {
  vi.restoreAllMocks();
});

const errorOf = async (response: Response) => apiErrorSchema.parse(await response.json()).error;
const eventsOf = async (action: string) =>
  (await env.DB.prepare('SELECT * FROM audit_logs WHERE action = ?').bind(action).all()).results;

/** A record that is stored already and matches `child()`. */
const storedChild = (overrides: Parameters<typeof givenRecord>[0] = {}) =>
  givenRecord({
    fiscal_year: 2569,
    hoscode: '00588',
    pid: '1',
    cid: '0000000000001',
    sex: '',
    birth: '2025-01-01',
    check_vhid: '',
    ...overrides,
  });

const storedChildren = async (count: number, overrides: Parameters<typeof givenRecord>[0] = {}) => {
  for (let i = 1; i <= count; i++) {
    await storedChild({ pid: String(i), cid: String(i).padStart(13, '0'), ...overrides });
  }
};

/** A browser of the same Session, for which `meanwhile` happens between reading the records and writing. */
const interrupted = (tab: Browser, meanwhile: () => Promise<unknown>) => {
  let batches = 0;
  const batch: D1Database['batch'] = async (statements) => {
    if (++batches === 2) await meanwhile();
    return env.DB.batch(statements);
  };
  const db = new Proxy(env.DB, {
    get: (target, name) => {
      if (name === 'batch') return batch;
      const value = Reflect.get(target, name) as unknown;
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  const slow = browser(undefined, { ...env, DB: db } as typeof env);
  for (const [name, value] of tab.cookies) slow.cookies.set(name, value);
  return { slow, happened: () => batches === 2 };
};

describe('Preflight', () => {
  it('reports how the file would change the Active Records, per Facility too, and writes nothing', async () => {
    await storedChildren(3);
    await storedChild({ pid: '9', cid: '0000000000009', is_active: 0 });
    await storedChild({ hoscode: '06422', pid: '7', cid: '0000000000007' }); // not in the file
    const tab = await importer();
    const before = await everythingStored();

    const answer = await preflight(tab, [
      ...children(2),
      child({ cid: '0000000000009' }),
      child({ cid: '0000000000010' }),
      child({ hoscode: '06499', cid: '0000000000011' }),
    ]);

    expect(answer).toEqual({
      fiscal_year: 2569,
      age_group: '1yr',
      mode: 'merge',
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      progress: 0,
      active_before: 3,
      matched: 3,
      new_records: 2,
      would_deactivate: 0,
      outside_cohort: 0,
      facilities: [
        {
          hoscode: '00588',
          active_before: 3,
          matched: 3,
          new_records: 1,
          would_deactivate: 0,
          outside_cohort: 0,
        },
        {
          hoscode: '06499',
          active_before: 0,
          matched: 0,
          new_records: 1,
          would_deactivate: 0,
          outside_cohort: 0,
        },
      ],
      risk: {
        zero_match_hoscodes: [],
        shrink_over_threshold: false,
        outside_cohort_birth_range: false,
      },
      shrink_threshold: 0.2,
      cohort_birth_range: { start: '2024-10-01', end: '2025-09-30' },
      outside_cohort_fiscal_year: null,
      required_confirmations: null,
    });
    expect(await everythingStored()).toEqual(before);
  });

  it('counts records of the same Fiscal Year and Age Group only', async () => {
    await storedChild({ fiscal_year: 2568 });
    await storedChild({ age_group: '2yr' });

    expect(await preflight(await importer(), [child()])).toMatchObject({
      active_before: 0,
      matched: 0,
      new_records: 1,
    });
  });

  it('asks for a typed number when no child of a Facility matches, however many others do', async () => {
    await storedChildren(20);
    await storedChild({ hoscode: '06422', pid: '50', cid: '0000000000050' });

    const answer = await preflight(await importer(), [
      ...children(20),
      ...children(3, { hoscode: '06422' }, 60),
    ]);

    expect(answer.risk.zero_match_hoscodes).toEqual(['06422']);
    expect(answer.required_confirmations).toEqual({ existing_children: 3 });
  });

  it('does not take a match with a deactivated record for a match with a current child', async () => {
    await storedChild({ is_active: 0, deactivated_by_batch: 'batch-2' });
    await storedChild({ pid: '2', cid: '0000000000002' });

    const answer = await preflight(await importer(), [child()]);

    expect(answer).toMatchObject({ matched: 1, new_records: 0 });
    expect(answer.risk.zero_match_hoscodes).toEqual(['00588']);
    expect(answer.required_confirmations).toEqual({ existing_children: 1 });
  });

  it.each([
    ['1yr', '2024-10-01', '2025-09-30', '2024-09-30', '2025-10-01'],
    ['2yr', '2023-10-01', '2024-09-30', '2023-09-30', '2024-10-01'],
    ['3yr', '2022-10-01', '2023-09-30', '2022-09-30', '2023-10-01'],
    ['5yr', '2020-10-01', '2021-09-30', '2020-09-30', '2021-10-01'],
  ])(
    'the Cohort Birth Range of %s holds %s and %s but not the day before or after',
    async (ageGroup, start, end, before, after) => {
      const tab = await importer();
      const path = `2569/${ageGroup}`;
      const born = (births: string[]) =>
        births.map((birth, i) =>
          child({ cid: String(i + 1).padStart(13, '0'), birth, bcg_date: after }),
        );

      const inside = await preflight(tab, born([start, end]), path);
      expect(inside.cohort_birth_range).toEqual({ start, end });
      expect(inside.outside_cohort).toBe(0);
      const outside = await preflight(tab, born([start, before, after]), path);
      expect(outside.outside_cohort).toBe(2);
      expect(outside.required_confirmations).toEqual({ outside_cohort: 2 });
      expect(outside.outside_cohort_fiscal_year).toBeNull(); // the two belong to different years
    },
  );

  it('names the Fiscal Year that all births outside the range belong to', async () => {
    const births2568 = children(2, { birth: '2024-03-01' });
    const answer = await preflight(await importer(), births2568);
    expect(answer.risk.outside_cohort_birth_range).toBe(true);
    expect(answer.outside_cohort_fiscal_year).toBe(2568);
  });

  it('asks for one number per risk', async () => {
    await storedChild({ pid: '99', cid: '0000000000099' });
    const answer = await preflight(await importer(), [
      ...children(2),
      child({ cid: '0000000000003', birth: '2024-03-01' }),
    ]);
    expect(answer.required_confirmations).toEqual({ existing_children: 3, outside_cohort: 1 });
  });
});

describe('a file that cannot be imported is refused at Preflight, with the reason', () => {
  it.each<[string, File | unknown[], RegExp]>([
    ['an empty list', [], /ไฟล์ว่าง/],
    ['no list', jsonFile({ data: [child()] }), /JSON/],
    ['broken JSON', jsonFile('[{"name":"ข้อมูล"'), /JSON/],
    ['a missing column', [{ ...child(), hoscode: undefined }], /hoscode/],
    ['no vaccine date column', [{ ...child(), bcg_date: undefined }], /วันที่วัคซีน/],
    ['an impossible birth', [child({ birth: '2025-02-30' })], /birth/],
    ['a day-first date', [child({ bcg_date: '01/05/2567' })], /bcg_date/],
    ['a CID of the wrong length', [child({ cid: '12345678901234' })], /CID/],
    ['a masked CID without a PID', [child({ cid: '123456*******', pid: '' })], /PID/],
    ['the same person twice', [child(), child()], /แถว 3.*ซ้ำ/],
    ['the file of another Age Group', jsonFile([child()], 'EPI-5YEAR.json'), /กลุ่มอายุ/],
    ['a value that is a list', [child({ sex: ['1'] })], /sex/],
    ...['batch_id', 'is_active', 'deactivated_by_batch', 'fiscal_year', 'last_seen_batch'].map(
      (column): [string, unknown[], RegExp] => [
        `the system column ${column}`,
        [child({ [column]: '1' })],
        new RegExp(column),
      ],
    ),
  ])('%s', async (_case, file, reason) => {
    const tab = await importer();
    const before = await everythingStored();

    const response = await sendPreflight(tab, file);

    expect(response.status).toBe(400);
    const error = await errorOf(response);
    expect(error.code).toBe('INVALID_IMPORT_FILE');
    expect(error.message).toMatch(reason);
    expect(await everythingStored()).toEqual(before);
  });

  it('a PID that is stored with a different unmasked CID', async () => {
    await storedChild();
    const tab = await importer();
    const file = [child({ cid: '0000000000002', pid: '1' })];

    const error = await errorOf(await sendPreflight(tab, file));

    expect(error.code).toBe('INVALID_IMPORT_FILE');
    expect(error.message).toMatch(/แถว 2.*CID/);
    expect(error.message).not.toContain('0000000000');
  });

  it('a request without a file', async () => {
    const response = await (
      await importer()
    ).post('/api/imports/2569/1yr/preflight', new FormData());
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_IMPORT_REQUEST');
  });

  it('a body that is no form', async () => {
    const response = await (await importer()).post('/api/imports/2569/1yr/preflight', {});
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_IMPORT_REQUEST');
  });

  it('a file that is too large to read', async () => {
    const response = await sendPreflight(
      await importer(),
      jsonFile(' '.repeat(10 * 1024 * 1024 + 1)),
    );
    expect(response.status).toBe(413);
    expect(await codeOf(response)).toBe('IMPORT_FILE_TOO_LARGE');
  });
});

describe('a confirmed Import', () => {
  it('writes the Batch, its records and one Audit Log event that names the administrator', async () => {
    await storedChild();
    const tab = await importer();
    const batchId = crypto.randomUUID();

    const batch = await importFile(tab, [...children(2)], { batchId });

    expect(batch).toEqual({
      batch_id: batchId,
      fiscal_year: 2569,
      age_group: '1yr',
      mode: 'merge',
      inserted: 1,
      updated: 1,
      deactivated: 0,
      hoscodes: ['00588'],
      imported_at: expect.any(String),
      imported_by: 'boss@example.test',
    });
    expect(await historyOf(tab)).toEqual([batch]);
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(['1', '2']);
    expect(await eventsSeenBy(tab)).toEqual([
      {
        email: 'boss@example.test',
        action: 'cleanup_epi_data',
        details:
          `Batch ${batchId}: 0 deactivated (merge). 1yr FY 2569: 1 inserted, 1 updated; ` +
          'preflight: matched 1, new 1, would deactivate 0 of 1 active; zero-match facilities [], ' +
          'shrink over threshold false; outside cohort birth range 2024-10-01..2025-09-30: 0; ' +
          'confirmation not required; facilities [00588]',
      },
    ]);
    expect(await eventsOf('cleanup_epi_data')).toEqual([
      expect.objectContaining({
        age_group: '1yr',
        fiscal_year: 2569,
        timestamp: batch.imported_at,
        user_agent: 'Synthetic Browser/1.0',
      }),
    ]);
  });

  it('changes the As-of Date to its own time', async () => {
    const tab = await importer();
    expect((await answerTo(tab, '2569/1yr')).as_of).toBeNull();
    const { imported_at } = await importFile(tab, [child()]);
    expect((await answerTo(tab, '2569/1yr')).as_of).toBe(imported_at);
    expect((await answerTo(tab, '2569/2yr')).as_of).toBeNull();
    const second = await importFile(tab, [child({ cid: '0000000000002' }), child()]);
    expect((await answerTo(tab, '2569/1yr')).as_of).toBe(second.imported_at);
  });

  it('deactivates nobody who is missing from the file', async () => {
    await storedChildren(3);
    await storedChild({ hoscode: '06422', pid: '7', cid: '0000000000007' });
    const tab = await importer();

    const batch = await importFile(tab, [child()]);

    expect(batch.deactivated).toBe(0);
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(['1', '2', '3', '7']);
  });

  it('keeps the columns that the file does not have and clears the cells that it leaves empty', async () => {
    const tab = await importer();
    await importFile(tab, [child({ hbv1_date: '2025-01-02', addr: '12', sex: '1' })]);
    await importFile(tab, [child({ sex: '1', hbv1_date: '', opv1_date: '2025-03-01' })]);

    const { records } = await answerTo(tab, '2569/1yr');

    expect(records).toHaveLength(1);
    expect(records[0]!.fields).toEqual({
      hosname: 'รพ.สต. จำลอง',
      name: 'ข้อมูล',
      lname: 'จำลอง',
      bcg_date: '2025-01-01',
      addr: '12',
      hbv1_date: '',
      opv1_date: '2025-03-01',
    });
  });

  it('makes a deactivated child active again, and forgets which Batch deactivated them', async () => {
    await storedChild({ is_active: 0, deactivated_by_batch: 'batch-2' });
    const tab = await importer();
    const { batch_id } = await importFile(tab, [child()]);

    expect(await env.DB.prepare('SELECT * FROM epi_records').all()).toMatchObject({
      results: [{ is_active: 1, deactivated_by_batch: null, batch_id, last_seen_batch: batch_id }],
    });
  });

  it('keeps Fiscal Years, Age Groups and Facilities apart', async () => {
    const tab = await importer();
    await importFile(tab, [child()]);
    await importFile(tab, [child()], { path: '2570/1yr' });
    await importFile(tab, [child()], { path: '2569/2yr' });
    await importFile(tab, [child({ hoscode: '06422' })]);
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(['1', '1']);
    expect(await pidsSeenBy(tab, '2570/1yr')).toEqual(['1']);
    expect(await pidsSeenBy(tab, '2569/2yr')).toEqual(['1']);
  });

  it.each(['1yr', '2yr', '3yr', '5yr'])(
    'tells people of %s apart by sex, birth and village, also under one masked CID',
    async (ageGroup) => {
      const path = `2569/${ageGroup}`;
      const tab = await importer();
      const base = child({ cid: '123456*******', pid: '001', sex: '1', check_vhid: '00123456' });
      const people = [
        base,
        { ...base, sex: '2' },
        { ...base, birth: '2025-01-02' },
        { ...base, check_vhid: '00123457' },
        { ...base, pid: '002' },
      ];
      expect(await importFile(tab, people, { path })).toMatchObject({ inserted: 5, updated: 0 });

      const moved = people.map((person, i) => ({ ...person, addr: `address-${i}` }));
      expect(await importFile(tab, moved, { path })).toMatchObject({ inserted: 0, updated: 5 });
      const { records } = await answerTo(tab, path);
      expect(records.map((record) => record.fields.addr)).toEqual(moved.map(({ addr }) => addr));
    },
  );

  it('tells people without a PID apart by their CID', async () => {
    const tab = await importer();
    const file = [child({ pid: '' }), child({ cid: '0000000000002', pid: null })];
    expect(await importFile(tab, file)).toMatchObject({ inserted: 2 });
    expect(await importFile(tab, file)).toMatchObject({ inserted: 0, updated: 2 });
  });

  it('takes an unmasked CID in place of a masked one', async () => {
    const tab = await importer();
    await importFile(tab, [child({ cid: '000000*******', pid: '1' })]);
    await importFile(tab, [child()]);
    expect((await answerTo(tab, '2569/1yr')).records.map((record) => record.cid)).toEqual([
      '0000000000001',
    ]);
  });

  it.each(['xlsx', 'biff8'] as const)(
    'reads a workbook (%s) whose codes lost their leading zeroes and whose dates are date cells',
    async (bookType) => {
      const file = workbookFile(
        [
          child({
            hoscode: 588,
            cid: 1,
            pid: 7,
            birth: new Date(2025, 0, 1),
            bcg_date: new Date(2025, 0, 2),
            bcg_hospcode: 6422,
          }),
        ],
        bookType,
      );
      const tab = await importer();

      await importFile(tab, file);

      const [record] = (await answerTo(tab, '2569/1yr')).records;
      expect(record).toMatchObject({
        hoscode: '00588',
        pid: '7',
        cid: '0000000000001',
        birth: '2025-01-01',
        fields: { bcg_date: '2025-01-02', bcg_hospcode: '06422' },
      });
    },
  );

  it('stores every value as text', async () => {
    const tab = await importer();
    await importFile(tab, [child({ sex: 1, check_vhid: 420601, nation: 99, result: true })]);
    const [record] = (await answerTo(tab, '2569/1yr')).records;
    expect(record).toMatchObject({ sex: '1', check_vhid: '420601' });
    expect(record!.fields).toMatchObject({ nation: '99', result: 'true' });
  });

  it('writes a whole district in the order of the file', async () => {
    const tab = await importer();
    const batch = await importFile(tab, children(1200));
    expect(batch.inserted).toBe(1200);
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(
      Array.from({ length: 1200 }, (_, i) => String(i + 1)),
    );
    expect(await eventsOf('cleanup_epi_data')).toHaveLength(1);
  });
});

describe('Full-File Sync', () => {
  const stateOf = async (condition = 'TRUE') =>
    (
      await env.DB.prepare(
        `SELECT hoscode, pid, is_active, deactivated_by_batch FROM epi_records
         WHERE ${condition} ORDER BY id`,
      ).all()
    ).results;

  it('Preflight reports whom it would deactivate, per Facility too, and writes nothing', async () => {
    await storedChildren(5);
    await storedChild({ pid: '9', cid: '0000000000009', is_active: 0 }); // counts for nobody
    await storedChild({ hoscode: '06422', pid: '7', cid: '0000000000007' });
    await storedChild({ hoscode: '06499', pid: '8', cid: '0000000000008' }); // not in the file
    const tab = await importer();
    const before = await everythingStored();

    const file = [...children(4), child({ hoscode: '06422', cid: '0000000000007' })];
    const answer = await preflight(tab, file, undefined, 'sync');

    expect(answer).toMatchObject({
      mode: 'sync',
      active_before: 6,
      matched: 5,
      new_records: 0,
      would_deactivate: 1,
      facilities: [
        { hoscode: '00588', active_before: 5, would_deactivate: 1 },
        { hoscode: '06422', active_before: 1, would_deactivate: 0 },
      ],
      risk: { zero_match_hoscodes: [], shrink_over_threshold: false },
      required_confirmations: null,
    });
    expect(await everythingStored()).toEqual(before);
  });

  it('asks for the number of children it would deactivate when that is more than 20%', async () => {
    await storedChildren(10);
    const tab = await importer();
    const keeping = (count: number) => preflight(tab, children(count), undefined, 'sync');

    expect(await keeping(8)).toMatchObject({
      would_deactivate: 2,
      risk: { shrink_over_threshold: false },
      required_confirmations: null,
    });
    expect(await keeping(7)).toMatchObject({
      would_deactivate: 3,
      shrink_threshold: 0.2,
      risk: { shrink_over_threshold: true },
      required_confirmations: { existing_children: 3 },
    });
    expect((await preflight(tab, children(7))).risk.shrink_over_threshold).toBe(false);
  });

  it('asks for that number too when no child of one Facility matches, however few they are', async () => {
    await storedChildren(20);
    await storedChild({ hoscode: '06422', pid: '50', cid: '0000000000050' });
    const file = [...children(20), ...children(3, { hoscode: '06422' }, 60)];

    const answer = await preflight(await importer(), file, undefined, 'sync');

    expect(answer.risk).toMatchObject({
      zero_match_hoscodes: ['06422'],
      shrink_over_threshold: false,
    });
    expect(answer.required_confirmations).toEqual({ existing_children: 1 });
  });

  it('deactivates and keeps those of its Facilities who are not in the file, and names the Batch', async () => {
    await storedChildren(3);
    await storedChild({ pid: '9', cid: '9'.repeat(13), is_active: 0, deactivated_by_batch: 'old' });
    await storedChild({ hoscode: '06422', pid: '7', cid: '0000000000007' });
    await storedChild({ age_group: '2yr', pid: '2', cid: '0000000000002' });
    await storedChild({ fiscal_year: 2570, pid: '2', cid: '0000000000002' });
    const tab = await importer();

    const batch = await importFile(tab, [child(), child({ cid: '0000000000004' })], {
      mode: 'sync',
    });

    expect(batch).toMatchObject({ mode: 'sync', inserted: 1, updated: 1, deactivated: 2 });
    expect(await historyOf(tab)).toEqual([batch]);
    const active = { is_active: 1, deactivated_by_batch: null };
    const deactivated = { is_active: 0, deactivated_by_batch: batch.batch_id };
    expect(await stateOf("age_group = '1yr' AND fiscal_year = 2569")).toEqual([
      { hoscode: '00588', pid: '1', ...active },
      { hoscode: '00588', pid: '2', ...deactivated },
      { hoscode: '00588', pid: '3', ...deactivated },
      { hoscode: '00588', pid: '9', is_active: 0, deactivated_by_batch: 'old' },
      { hoscode: '06422', pid: '7', ...active }, // a Facility that the file does not have
      { hoscode: '00588', pid: '4', ...active },
    ]);
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(['1', '7', '4']);
    expect(await pidsSeenBy(tab, '2569/2yr')).toEqual(['2']);
    expect(await pidsSeenBy(tab, '2570/1yr')).toEqual(['2']);
  });

  it('tells the Audit Log how many children it deactivated, in one event', async () => {
    await storedChildren(3);
    const tab = await importer();
    const { batch_id } = await importFile(tab, [child()], { mode: 'sync' });

    const events = await eventsSeenBy(tab);
    expect(events).toHaveLength(1);
    expect(events[0]!.details).toBe(
      `Batch ${batch_id}: 2 deactivated (sync). 1yr FY 2569: 0 inserted, 1 updated; ` +
        'preflight: matched 1, new 0, would deactivate 2 of 3 active; zero-match facilities [], ' +
        'shrink over threshold true; outside cohort birth range 2024-10-01..2025-09-30: 0; ' +
        'typed existing children 2; facilities [00588]',
    );
  });

  it('brings a child back when a later file has them again', async () => {
    const tab = await importer();
    await importFile(tab, children(6));
    await importFile(tab, children(5), { mode: 'sync' });
    expect(await pidsSeenBy(tab, '2569/1yr')).toEqual(['1', '2', '3', '4', '5']);
    await importFile(tab, children(6), { mode: 'sync' });
    expect(await stateOf("pid = '6'")).toEqual([
      { hoscode: '00588', pid: '6', is_active: 1, deactivated_by_batch: null },
    ]);
  });

  it.each([
    ['sync', 'merge'],
    ['merge', 'sync'],
  ] as const)(
    'a Preflight in the mode %s confirms no Import in the mode %s',
    async (seen, sent) => {
      await storedChildren(6);
      const tab = await importer();
      const { fingerprint, progress } = await preflight(tab, children(5), undefined, seen);
      const before = await everythingStored();

      const response = await sendConfirmation(tab, children(5), {
        fingerprint,
        progress,
        mode: sent,
      });

      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe('DIFFERENT_FILE');
      expect(await everythingStored()).toEqual(before);
    },
  );

  it('a mode that does not exist is refused', async () => {
    const tab = await importer();
    for (const response of [
      await sendPreflight(tab, [child()], undefined, { mode: 'replace' }),
      await sendConfirmation(tab, [child()], { fingerprint: 'x', mode: 'replace' }),
    ]) {
      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe('INVALID_IMPORT_REQUEST');
    }
  });

  it('deactivates nobody when the file is not valid', async () => {
    await storedChildren(6);
    const tab = await importer();
    const before = await everythingStored();
    const file = [...children(5), child({ cid: '0000000000007', birth: '2025-02-30' })];
    const response = await sendPreflight(tab, file, undefined, { mode: 'sync' });
    expect(await codeOf(response)).toBe('INVALID_IMPORT_FILE');
    expect(await everythingStored()).toEqual(before);
  });
});

describe('what a confirmation has to bring', () => {
  const refused = async (response: Response, status: number, code: string) => {
    expect(await codeOf(response)).toBe(code);
    expect(response.status).toBe(status);
  };

  it('refuses a file other than the one that was preflighted', async () => {
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const before = await everythingStored();

    const changed = [child({ bcg_date: '2025-01-02' })];
    await refused(
      await sendConfirmation(tab, changed, { fingerprint, progress }),
      409,
      'DIFFERENT_FILE',
    );
    await refused(await sendConfirmation(tab, [child()], {}), 409, 'DIFFERENT_FILE');
    expect(await everythingStored()).toEqual(before);
  });

  it.each(['2570/1yr', '2569/2yr'])(
    'refuses a Preflight of another Fiscal Year or Age Group (%s)',
    async (path) => {
      const tab = await importer();
      const { fingerprint, progress } = await preflight(tab, [child()]);
      const response = await sendConfirmation(
        tab,
        [child()],
        { fingerprint, progress },
        undefined,
        path,
      );
      await refused(response, 409, 'DIFFERENT_FILE');
    },
  );

  it('refuses the Preflight of another administrator', async () => {
    const { fingerprint, progress } = await preflight(await importer(), [child()]);
    const response = await sendConfirmation(await importer(), [child()], { fingerprint, progress });
    await refused(response, 409, 'DIFFERENT_FILE');
  });

  it.each([
    ['no number', {}],
    ['one of the two', { existing_children: '3' }],
    ['the other of the two', { outside_cohort: '1' }],
    ['a wrong number', { existing_children: '3', outside_cohort: '2' }],
    ['an empty number', { existing_children: '3', outside_cohort: '' }],
    ['a number that only equals it', { existing_children: '3', outside_cohort: '1.0' }],
  ])('writes nothing for a risky file with %s', async (_case, typed) => {
    await storedChild({ pid: '99', cid: '0000000000099' });
    const file = [...children(2), child({ cid: '0000000000003', birth: '2024-03-01' })];
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, file);
    const before = await everythingStored();

    const response = await sendConfirmation(tab, file, {
      fingerprint,
      progress,
      ...typed,
    } as Record<string, string | number>);

    await refused(response, 409, 'TYPED_NUMBER_MISMATCH');
    expect(await everythingStored()).toEqual(before);
  });

  it('writes a risky file with every number typed, and the event tells them', async () => {
    await storedChild({ pid: '99', cid: '0000000000099' });
    const file = [...children(2), child({ cid: '0000000000003', birth: '2024-03-01' })];
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, file);
    const typed = { existing_children: ' 3 ', outside_cohort: '1' };
    expect((await sendConfirmation(tab, file, { fingerprint, progress, ...typed })).status).toBe(
      200,
    );
    const [event] = await eventsSeenBy(tab);
    expect(event!.details).toContain(
      'zero-match facilities [00588], shrink over threshold false; ' +
        'outside cohort birth range 2024-10-01..2025-09-30: 1 (births match FY 2568); ' +
        'typed existing children 3, outside cohort 1',
    );
  });

  it('asks again when the file became risky after its Preflight', async () => {
    const tab = await importer();
    const { fingerprint, progress, required_confirmations } = await preflight(tab, [child()]);
    expect(required_confirmations).toBeNull();
    await storedChild({ pid: '99', cid: '0000000000099' });

    const response = await sendConfirmation(tab, [child()], { fingerprint, progress });
    await refused(response, 409, 'TYPED_NUMBER_MISMATCH');
    expect(await historyOf(tab)).toEqual([]);
  });

  it('needs a command reference that is a UUID', async () => {
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const response = await sendConfirmation(tab, [child()], { fingerprint, progress }, 'batch-1');
    await refused(response, 400, 'INVALID_IMPORT_REQUEST');
  });
});

describe('the same command reference sent again', () => {
  it('answers what happened the first time and writes nothing', async () => {
    const tab = await importer();
    const file = children(2);
    const batchId = crypto.randomUUID();
    const first = await importFile(tab, file, { batchId });
    await importFile(tab, [child({ cid: '0000000000003' }), child()]); // life goes on
    const before = await everythingStored();

    const { fingerprint, progress } = await preflight(tab, file);
    const again = await sendConfirmation(tab, file, { fingerprint, progress }, batchId);

    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    expect(await everythingStored()).toEqual(before);
  });

  it('needs no typed number again: the numbers have changed by the Import itself', async () => {
    await storedChild({ pid: '99', cid: '0000000000099' });
    const tab = await importer();
    const batchId = crypto.randomUUID();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const confirm = () =>
      sendConfirmation(tab, [child()], { fingerprint, progress, existing_children: '1' }, batchId);
    const first = await confirm();
    expect(first.status).toBe(200);
    expect(await (await confirm()).json()).toEqual(await first.json());
    expect(await historyOf(tab)).toHaveLength(1);
  });

  it('is refused for another file', async () => {
    const tab = await importer();
    const batchId = crypto.randomUUID();
    await importFile(tab, [child()], { batchId });
    const before = await everythingStored();

    const other = children(2);
    const { fingerprint, progress } = await preflight(tab, other);
    const response = await sendConfirmation(tab, other, { fingerprint, progress }, batchId);

    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('REFERENCE_USED');
    expect(await everythingStored()).toEqual(before);
  });

  it('writes one Batch when both arrive at once, and answers both the same', async () => {
    const tab = await importer();
    const batchId = crypto.randomUUID();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const answers = await Promise.all(
      [1, 2].map(() => sendConfirmation(tab, [child()], { fingerprint, progress }, batchId)),
    );
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect(await answers[0]!.json()).toEqual(await answers[1]!.json());
    expect(await historyOf(tab)).toHaveLength(1);
    expect(await eventsOf('cleanup_epi_data')).toHaveLength(1);
  });

  it('answers the original outcome when the other one commits just before this one writes', async () => {
    const tab = await importer();
    const batchId = crypto.randomUUID();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const confirm = (as: Browser) =>
      sendConfirmation(as, [child()], { fingerprint, progress }, batchId);
    let first: unknown;
    const { slow } = interrupted(tab, async () => {
      first = await (await confirm(tab)).json();
    });

    const second = await confirm(slow);

    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(first);
    expect(await historyOf(tab)).toEqual([first]);
  });

  it('is refused when it writes another file, of another Facility, just before this one writes', async () => {
    const tab = await importer();
    const batchId = crypto.randomUUID();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const { slow } = interrupted(tab, () =>
      importFile(tab, [child({ hoscode: '06422' })], { batchId }),
    );

    const response = await sendConfirmation(slow, [child()], { fingerprint, progress }, batchId);

    expect(await codeOf(response)).toBe('REFERENCE_USED');
    expect(response.status).toBe(409);
    expect((await historyOf(tab)).map(({ hoscodes }) => hoscodes)).toEqual([['06422']]);
  });
});

describe('all or nothing', () => {
  const failWhen = async (table: string, condition: string) => {
    await env.DB.prepare(
      `CREATE TRIGGER forced_failure BEFORE INSERT ON ${table} WHEN ${condition}
       BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    ).run();
  };
  afterEach(() => env.DB.prepare('DROP TRIGGER IF EXISTS forced_failure').run());

  it.each([
    ['the last record', 'epi_records', "NEW.pid = '1200'"],
    ['the Audit Log event', 'audit_logs', "NEW.action = 'cleanup_epi_data'"],
    ['the Batch itself', 'import_batches', 'TRUE'],
  ])('a failure while writing %s leaves no trace', async (_what, table, condition) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await storedChild({ fields: '{"addr":"before"}' });
    const tab = await importer();
    const file = children(1200, { addr: 'after' });
    const { fingerprint, progress } = await preflight(tab, file);
    const batchId = crypto.randomUUID();
    const before = await everythingStored();
    await failWhen(table, condition);

    const response = await sendConfirmation(tab, file, { fingerprint, progress }, batchId);

    expect(response.status).toBe(500);
    expect(await everythingStored()).toEqual(before);
    expect(await historyOf(tab)).toEqual([]);
    expect((await answerTo(tab, '2569/1yr')).as_of).toBeNull();
    const said = JSON.stringify(log.mock.calls.map((call) => call.map(String)));
    expect(said + (await response.text())).not.toMatch(/ข้อมูล|จำลอง|00000000/);

    // The reference is free: the same confirmation works once the database does
    await env.DB.prepare('DROP TRIGGER forced_failure').run();
    expect((await sendConfirmation(tab, file, { fingerprint, progress }, batchId)).status).toBe(
      200,
    );
  });

  it('a failure while writing the event of a Full-File Sync deactivates nobody', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await storedChildren(6);
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, children(5), undefined, 'sync');
    const before = await everythingStored();
    await failWhen('audit_logs', "NEW.action = 'cleanup_epi_data'");

    const response = await sendConfirmation(tab, children(5), {
      fingerprint,
      progress,
      mode: 'sync',
    });

    expect(response.status).toBe(500);
    expect(await everythingStored()).toEqual(before);
  });
});

describe('a Stale Preflight', () => {
  const refusedAsStale = async (response: Response) => {
    expect(await codeOf(response)).toBe('STALE_PREFLIGHT');
    expect(response.status).toBe(409);
  };
  /** A file for two Facilities, of which other Imports touch one. */
  const twoFacilities = [child(), child({ hoscode: '06422', cid: '0000000000002' })];

  it('is refused after another Batch touched one of its Facilities, until it is run again', async () => {
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, twoFacilities);
    await importFile(await importer(), [child({ hoscode: '06422', cid: '0000000000003' })]);
    const before = await everythingStored();

    await refusedAsStale(await sendConfirmation(tab, twoFacilities, { fingerprint, progress }));

    expect(await everythingStored()).toEqual(before);
    expect(await importFile(tab, twoFacilities)).toMatchObject({ inserted: 2 });
  });

  it('is refused after an Import Undo of such a Batch', async () => {
    const tab = await importer();
    const { batch_id } = await importFile(tab, [child({ hoscode: '06422' })]);
    const { fingerprint, progress } = await preflight(tab, twoFacilities);
    // Issue #249 brings the request that does this
    await env.DB.prepare('UPDATE import_batches SET undone_at = imported_at WHERE batch_id = ?')
      .bind(batch_id)
      .run();
    const before = await everythingStored();

    await refusedAsStale(await sendConfirmation(tab, twoFacilities, { fingerprint, progress }));

    expect(await everythingStored()).toEqual(before);
  });

  it('is not made by Batches of other Facilities, Fiscal Years or Age Groups, nor by a Preflight', async () => {
    const tab = await importer();
    const other = await importer();
    const { fingerprint, progress } = await preflight(tab, twoFacilities);
    await importFile(other, [child({ hoscode: '06499' })]);
    await importFile(other, twoFacilities, { path: '2570/1yr' });
    await importFile(other, twoFacilities, { path: '2569/2yr' });
    await preflight(other, twoFacilities);

    const response = await sendConfirmation(tab, twoFacilities, { fingerprint, progress });
    expect(response.status).toBe(200);
  });

  it('is what a confirmation has when it does not say what its Preflight saw', async () => {
    const tab = await importer();
    const { fingerprint } = await preflight(tab, [child()]);
    await refusedAsStale(await sendConfirmation(tab, [child()], { fingerprint }));
    expect(await historyOf(tab)).toEqual([]);
  });

  it('of two competing confirmations exactly one succeeds', async () => {
    await storedChildren(6);
    const rivals = await Promise.all(
      [5, 6].map(async (count) => {
        const tab = await importer();
        const file = children(count);
        return { tab, file, seen: await preflight(tab, file, undefined, 'sync') };
      }),
    );

    const answers = await Promise.all(
      rivals.map(({ tab, file, seen: { fingerprint, progress } }) =>
        sendConfirmation(tab, file, { fingerprint, progress, mode: 'sync' }),
      ),
    );

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    await refusedAsStale(answers.find(({ status }) => status === 409)!);
    const winner = await answers.find(({ status }) => status === 200)!.json();
    expect(await historyOf(rivals[0]!.tab)).toEqual([winner]);
    expect(await eventsOf('cleanup_epi_data')).toHaveLength(1);
  });

  it('is refused by the write transaction when the other Batch commits just before it', async () => {
    await storedChildren(3);
    const other = await importer();
    const tab = await importer();
    const typed = { existing_children: 2, mode: 'sync' };
    const { fingerprint, progress } = await preflight(tab, [child()], undefined, 'sync');
    let before: unknown;
    const { slow, happened } = interrupted(tab, async () => {
      await importFile(other, children(3));
      before = await everythingStored();
    });

    const response = await sendConfirmation(slow, [child()], { fingerprint, progress, ...typed });

    await refusedAsStale(response);
    expect(happened()).toBe(true);
    expect(await everythingStored()).toEqual(before);
    expect(await pidsSeenBy(other, '2569/1yr')).toEqual(['1', '2', '3']);
  });

  it('is not made by a Batch of another Facility that commits just before it', async () => {
    const other = await importer();
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const { slow, happened } = interrupted(tab, () =>
      importFile(other, [child({ hoscode: '06422' })]),
    );

    const response = await sendConfirmation(slow, [child()], { fingerprint, progress });

    expect(response.status).toBe(200);
    expect(happened()).toBe(true);
    expect((await historyOf(tab)).map(({ hoscodes }) => hoscodes)).toEqual([['00588'], ['06422']]);
  });
});

describe('the history of Batches', () => {
  it('lists those of one Fiscal Year and Age Group, newest first', async () => {
    const tab = await importer();
    const first = await importFile(tab, [child()]);
    const second = await importFile(tab, children(2));
    const elsewhere = await importFile(tab, [child()], { path: '2569/2yr' });

    expect(await historyOf(tab)).toEqual([second, first]);
    expect(await historyOf(tab, '2569/2yr')).toEqual([elsewhere]);
    expect(await historyOf(tab, '2570/1yr')).toEqual([]);
  });
});

describe('who may import', () => {
  const requests = (tab: Awaited<ReturnType<typeof importer>>) => [
    tab.get('/api/imports/2569/1yr'),
    sendPreflight(tab, [child()]),
    sendConfirmation(tab, [child()], { fingerprint: 'x' }),
  ];
  const statuses = async (tab: Awaited<ReturnType<typeof importer>>) =>
    (await Promise.all(requests(tab))).map(({ status }) => status);

  it('not a visitor, nor a User without the admin Role, also of the District Office', async () => {
    expect(await statuses(browser())).toEqual([401, 401, 401]);
    expect(await statuses(await signedInAs({ hoscode: '00588' }))).toEqual([403, 403, 403]);
  });

  it('a superadmin', async () => {
    const batch = await importFile(await importer({ role: 'superadmin' }), [child()]);
    expect(batch.inserted).toBe(1);
  });

  it('not a page of another site', async () => {
    const form = new FormData();
    form.set('file', jsonFile([child()]));
    const response = await (
      await importer()
    ).post('/api/imports/2569/1yr/preflight', form, 'https://elsewhere.example.test');
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe('WRONG_ORIGIN');
  });

  it.each(['2027/1yr', '2569/4yr', 'abcd/1yr'])('%s is no address', async (path) => {
    const tab = await importer();
    for (const response of [
      await tab.get(`/api/imports/${path}`),
      await sendPreflight(tab, [child()], path),
      await sendConfirmation(tab, [child()], { fingerprint: 'x' }, undefined, path),
    ]) {
      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe('INVALID_IMPORT_REQUEST');
    }
  });

  it('not one administrator too often, while another still can', async () => {
    const busy = await importer();
    let response = await sendPreflight(busy, [child()]);
    for (let i = 0; i < 20; i++) response = await sendPreflight(busy, [child()]);
    expect(response.status).toBe(429);
    expect(await codeOf(response)).toBe('TOO_MANY_IMPORT_REQUESTS');

    expect((await sendPreflight(await importer(), [child()])).status).toBe(200);
  });

  it('a Session that ended says so before anything about the file', async () => {
    const id = 'importer-gone';
    await importer({ id, google_id: id });
    await env.DB.prepare('DELETE FROM sessions').run();
    const [name, value] = (await givenSession(id, { expiresInMs: -1 })).split('=');
    const tab = browser();
    tab.cookies.set(name!, value!);
    expect((await sendPreflight(tab, [])).status).toBe(401);
  });
});

it('no answer and no event holds a name, a CID or a birth date of a child', async () => {
  const tab = await importer();
  const file = [child({ name: 'ลับมาก', cid: '1234567890123', birth: '2025-02-03' })];
  const batchId = crypto.randomUUID();
  const texts = [await (await sendPreflight(tab, file)).text()];
  await importFile(tab, file, { batchId });
  texts.push(await (await tab.get('/api/imports/2569/1yr')).text());
  texts.push(JSON.stringify(await eventsSeenBy(tab)));
  expect(texts.join('\n')).not.toMatch(/ลับมาก|1234567890123|2025-02-03/);
});
