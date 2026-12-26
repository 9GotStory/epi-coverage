/**
 * Issue #252 — the Worker computes the Dashboard Summaries: with every Import, Full-File Sync and Import
 * Undo, and in a Summary Regeneration. Issue #291 — also once a day, and when Vaccine Rules are saved. Over
 * HTTP and through the scheduled entry of the Worker. All data is synthetic.
 */
import {
  dashboardSummariesAnswerSchema,
  summaryPeriodSchema,
  summaryRegenerationSchema,
} from '@shared/dashboardSummaries';
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cloudflareConfig from '../../cloudflare.config';
import { DAILY_SUMMARIES } from './dailySummaries';
import worker from './index';
import { answerTo, givenRecord, resetRecords } from './test/epiRecords';
import {
  child,
  children,
  eventsOf,
  everythingStored,
  importer,
  importFile,
  interrupted,
  preflight,
  sendConfirmation,
  sendUndo,
  storedChild,
  undoLatest,
} from './test/imports';
import { type Browser, browser, ORIGIN, signedInAs } from './test/signIn';
import clientSummaries from './test/clientSummaries.json';
import { COMPUTED_AT, RECORDS, RULES } from './test/summaryFixture';
import { AGE_GROUPS, codeOf, eventsSeenBy, givenRule, rulesOf } from './test/vaccineRules';

const SCOPE = '2569/1yr';
const sync = { mode: 'sync' } as const;
/** BCG at birth, in View 2. The children of `child()` have it. */
const givenBcgRule = (overrides: Parameters<typeof givenRule>[0] = {}) =>
  givenRule({
    ...{ view_type: 2, vaccine_group: 'BCG', display_name: 'BCG', logic_type: 'ALL' },
    ...{ required_fields: '["bcg_date"]', branch_alt_fields: '[]', target_age_months: 0 },
    ...{ date_checks: null, born_on_or_after: null },
    ...overrides,
  });

beforeEach(async () => {
  await resetRecords();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(COMPUTED_AT) });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await env.DB.prepare('DROP TRIGGER IF EXISTS forced_failure').run();
});

/** Every summary of these years as a signed-in User reads it, by Age Group and period. */
async function summariesSeenBy(tab: Browser, years = '2569') {
  const seen: Record<string, Record<string, unknown>> = {};
  for (const period of summaryPeriodSchema.options) {
    const path = `/api/dashboard-summaries?fiscal_years=${years}&period=${period}`;
    const answer = dashboardSummariesAnswerSchema.parse(await (await tab.get(path)).json());
    for (const { age_group, summary } of answer.summaries) {
      (seen[age_group] ??= {})[period] = JSON.parse(JSON.stringify(summary));
    }
  }
  return seen;
}

const yearOf1 = async (tab: Browser) =>
  (await summariesSeenBy(tab))['1yr']?.all as
    { total: number; view2Passed: number; facilityBreakdownV2: { hoscode: string }[] } | undefined;

const sendRegeneration = (tab: Browser, year: number | string = 2569, body?: unknown) =>
  tab.post(`/api/dashboard-summaries/${year}/regenerate`, body);

async function regenerate(tab: Browser, year?: number) {
  const response = await sendRegeneration(tab, year);
  expect(response.status, await response.clone().text()).toBe(200);
  return summaryRegenerationSchema.parse(await response.json());
}

/** What was written with the records is what the stored records give when everything is computed again. */
async function expectUpToDate(tab: Browser) {
  const written = await summariesSeenBy(tab);
  await regenerate(tab);
  expect(await summariesSeenBy(tab)).toEqual(written);
}

const failWhen = (event: string, condition = 'TRUE') =>
  env.DB.prepare(
    `CREATE TRIGGER forced_failure BEFORE ${event} WHEN ${condition}
     BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
  ).run();

describe('the numbers', () => {
  beforeEach(async () => {
    for (const ageGroup of AGE_GROUPS) {
      for (const { fields, ...record } of RECORDS[ageGroup as keyof typeof RECORDS] ?? []) {
        await givenRecord({
          ...record,
          ...{ age_group: ageGroup, fiscal_year: 2569, fields: JSON.stringify(fields) },
        });
      }
    }
    const tab = await importer();
    for (const [ageGroup, rules] of Object.entries(RULES)) {
      const response = await tab.put(`/api/vaccine-rules/2569/${ageGroup}`, { rules });
      expect(response.status, await response.text()).toBe(204);
    }
  });

  it('are those that the browser computed, for the whole year and each quarter', async () => {
    const tab = await importer();
    await regenerate(tab);
    expect(await summariesSeenBy(tab)).toEqual(clientSummaries);
  });

  it('change with the Thai calendar day, not the UTC one', async () => {
    const tab = await importer();
    const pendingAt = async (time: string) => {
      vi.setSystemTime(time);
      await regenerate(tab);
      return (await summariesSeenBy(tab))['1yr']!.all as { view2PendingCount: number };
    };
    const before = await pendingAt('2025-12-09T16:59:59.000Z');
    const after = await pendingAt('2025-12-09T17:00:00.000Z');
    expect(before.view2PendingCount).toBe(after.view2PendingCount + 1);
  });

  it('come from the records, whatever numbers the request holds', async () => {
    const tab = await importer();
    const madeUp = { summary: { total: 999, view2Coverage: 100, view2Passed: 999 } };
    expect((await sendRegeneration(tab, 2569, madeUp)).status).toBe(200);
    expect(await summariesSeenBy(tab)).toEqual(clientSummaries);

    const before = await everythingStored();
    for (const path of ['', '/2569', '/2569/1yr']) {
      for (const method of ['post', 'put', 'patch'] as const) {
        const response = await tab[method](`/api/dashboard-summaries${path}`, madeUp);
        expect(response.status).toBe(404);
      }
    }
    expect(await everythingStored()).toEqual(before);
  });
});

describe('an Import writes the summaries of its Age Group and Fiscal Year', () => {
  it('of the whole district, and no others', async () => {
    await givenBcgRule();
    await storedChild({ hoscode: '06422', fields: '{"bcg_date":""}' });
    await storedChild({ fiscal_year: 2570 });
    await storedChild({ age_group: '2yr' });
    const tab = await importer();

    await importFile(tab, children(2));

    const seen = await summariesSeenBy(tab, '2569,2570');
    expect(Object.keys(seen)).toEqual(['1yr']);
    expect(Object.keys(seen['1yr']!).sort()).toEqual(['1', '2', '3', '4', 'all']);
    expect(seen['1yr']!.all).toMatchObject({ total: 3, view2Passed: 2, view2ApplicableTotal: 3 });
    expect(seen['1yr']!['1']).toMatchObject({ total: 0 }); // nobody was born then: a real zero
    expect(seen['1yr']!['2']).toMatchObject({ total: 3 });
    expect(await summariesSeenBy(tab, '2570')).toEqual({});
  });

  it.each(['merge', 'sync'] as const)('that its records give (%s)', async (mode) => {
    await givenBcgRule();
    // Two columns decide: the file has only one of them, so the other has to keep its value
    await givenBcgRule({
      ...{ rule_id: 'B', display_name: 'HBV', required_fields: '["hbv1_date"]' },
    });
    const hbv = '{"hosname":"ชื่อเดิม","bcg_date":"","hbv1_date":"2025-01-02"}';
    await storedChild({ pid: '1', cid: '0000000000001', fields: hbv });
    await storedChild({ pid: '2', cid: '0000000000002', fields: hbv, is_active: 0 });
    await storedChild({ pid: '3', cid: '0000000000003', fields: hbv }); // not in the file
    await storedChild({ pid: '4', cid: '0000000000004', fields: hbv, is_active: 0 });
    await storedChild({ hoscode: '06422', pid: '5', fields: hbv });
    await storedChild({ hoscode: '06422', pid: '6', fields: hbv, is_active: 0 });
    const tab = await importer();

    await importFile(tab, [...children(2), ...children(2, {}, 11)], { mode });

    const { records } = await answerTo(tab, SCOPE);
    expect(await yearOf1(tab)).toMatchObject({
      total: records.length,
      view2Passed: 2, // both have the BCG of the file and the HBV that was stored
    });
    await expectUpToDate(tab);
  });

  it('computed when the Batch was written', async () => {
    const batch = await importFile(await importer(), [child()]);
    const { results } = await env.DB.prepare(
      'SELECT DISTINCT computed_at FROM dashboard_summaries',
    ).all();
    expect(results).toEqual([{ computed_at: batch.imported_at }]);
  });

  it('also with a Batch of another Facility that commits just before it', async () => {
    const other = await importer();
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const { slow, happened } = interrupted(tab, () =>
      importFile(other, [child({ hoscode: '06422' })]),
    );

    const response = await sendConfirmation(slow, [child()], { fingerprint, progress });

    expect(response.status).toBe(200);
    expect(happened()).toBe(true);
    const { total, facilityBreakdownV2 } = (await yearOf1(tab))!;
    expect(total).toBe(2);
    expect(facilityBreakdownV2.map(({ hoscode }) => hoscode).sort()).toEqual(['00588', '06422']);
    await expectUpToDate(tab);
  });

  it('under the Vaccine Rules that are saved just before it', async () => {
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, [child()]);
    const { slow } = interrupted(tab, () => givenBcgRule());

    expect((await sendConfirmation(slow, [child()], { fingerprint, progress })).status).toBe(200);

    expect(await yearOf1(tab)).toMatchObject({ view2Passed: 1 });
    await expectUpToDate(tab);
  });
});

describe('an Import Undo', () => {
  it('writes the summaries of the records that it leaves', async () => {
    await givenBcgRule();
    const tab = await importer();
    await importFile(tab, children(3), sync);
    await importFile(tab, children(2), sync); // the third moved out
    const before = await summariesSeenBy(tab);
    await importFile(tab, children(4, { bcg_date: '' }, 101), sync);
    expect(await yearOf1(tab)).toMatchObject({ total: 4, view2Passed: 0 });

    await undoLatest(tab);

    expect(await summariesSeenBy(tab)).toEqual(before);
    expect(await yearOf1(tab)).toMatchObject({ total: 2, view2Passed: 2 });
    await expectUpToDate(tab);
  });

  it('that leaves no Active Record removes the summaries of that scope, and only those', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    await importFile(tab, children(2), { path: '2570/1yr' });
    await importFile(tab, children(2), { path: '2569/2yr' });

    await undoLatest(tab);

    expect(Object.keys(await summariesSeenBy(tab))).toEqual(['2yr']);
    expect(Object.keys(await summariesSeenBy(tab, '2570'))).toEqual(['1yr']);
    const years = await (await browser().get('/api/dashboard-summaries/years')).json();
    expect(years).toEqual({ years: { '1yr': [2570], '2yr': [2569], '3yr': [], '5yr': [] } });
  });

  it('uses the Vaccine Rules that are saved just before it', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    const { batch_id } = await importFile(tab, children(1, {}, 51));
    const { slow } = interrupted(tab, () => givenBcgRule(), 1);

    expect((await sendUndo(slow, batch_id)).status).toBe(200);

    expect(await yearOf1(tab)).toMatchObject({ total: 2, view2Passed: 2 });
  });
});

describe('Summary Regeneration', () => {
  it('computes every Age Group of the year again, and changes no record', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    await importFile(tab, children(1, { birth: '2024-01-01' }), { path: '2569/2yr' });
    await importFile(tab, children(1), { path: '2570/1yr' });
    const elsewhere = await summariesSeenBy(tab, '2570');
    await givenBcgRule();
    const [records, batches] = await everythingStored();
    expect(await yearOf1(tab)).toMatchObject({ view2Passed: 0 });

    vi.setSystemTime('2025-12-09T19:00:00.000Z');
    expect(await regenerate(tab)).toEqual({
      fiscal_year: 2569,
      age_groups: ['1yr', '2yr'],
      computed_at: '2025-12-09T19:00:00.000Z',
    });

    expect(await yearOf1(tab)).toMatchObject({ total: 2, view2Passed: 2 });
    expect((await everythingStored()).slice(0, 2)).toEqual([records, batches]);
    expect(await summariesSeenBy(tab, '2570')).toEqual(elsewhere);
  });

  it('removes the summaries of an Age Group without Active Records', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    await importFile(tab, children(1), { path: '2569/2yr' });
    await env.DB.prepare("UPDATE epi_records SET is_active = 0 WHERE age_group = '1yr'").run();

    expect(await regenerate(tab)).toMatchObject({ age_groups: ['2yr'] });
    expect(Object.keys(await summariesSeenBy(tab))).toEqual(['2yr']);

    await env.DB.prepare('DELETE FROM epi_records').run();
    expect(await regenerate(tab)).toMatchObject({ age_groups: [] });
    expect(await summariesSeenBy(tab)).toEqual({});
  });

  it('writes one Audit Log event, with the evaluation date', async () => {
    const tab = await importer();
    await importFile(tab, [child()]);
    await regenerate(tab);
    expect((await eventsSeenBy(tab)).at(-1)).toEqual({
      email: 'boss@example.test',
      action: 'regenerate_dashboard_summaries',
      details:
        'Regenerated the Dashboard Summaries of fiscal_year=2569, evaluated on 2025-12-10; ' +
        'computed [1yr]; without Active Records [2yr, 3yr, 5yr]',
    });
  });

  it('counts an Import that commits just before it writes, and is recorded once', async () => {
    const tab = await importer();
    await importFile(tab, [child()]);
    const other = await importer();
    const { slow, happened } = interrupted(
      tab,
      () => importFile(other, [child({ hoscode: '06422' })]),
      1,
    );

    expect((await sendRegeneration(slow)).status).toBe(200);

    expect(happened()).toBe(true);
    expect(await yearOf1(tab)).toMatchObject({ total: 2 });
    expect(await eventsOf('regenerate_dashboard_summaries')).toHaveLength(1);
  });

  it('is for administrators, from a page of the app', async () => {
    await storedChild();
    const before = await everythingStored();
    for (const [tab, status] of [
      [browser(), 401],
      [await signedInAs({ hoscode: '00588' }), 403],
    ] as const) {
      expect((await sendRegeneration(tab)).status).toBe(status);
    }
    const tab = await importer();
    const path = '/api/dashboard-summaries/2569/regenerate';
    expect((await tab.post(path, undefined, `${ORIGIN}.elsewhere.test`)).status).toBe(403);
    expect(await everythingStored()).toEqual(before);
    expect(await regenerate(await importer({ role: 'superadmin' }))).toMatchObject({
      age_groups: ['1yr'],
    });
  });

  it.each(['2026', 'abc'])('refuses %s, which is no Fiscal Year', async (year) => {
    const response = await sendRegeneration(await importer(), year);
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_SUMMARIES_REQUEST');
  });
});

describe('the daily run', () => {
  const runDaily = (bindings = env) =>
    worker.scheduled(createScheduledController({ cron: DAILY_SUMMARIES }), bindings);
  /** Due at 9 months, which `child()` reaches on 1 October 2025 and a child of 10 March on 10 December. */
  const givenDueAt9Months = (overrides: Parameters<typeof givenRule>[0] = {}) =>
    givenBcgRule({ target_age_months: 9, ...overrides });
  const pending = { birth: '2025-03-10', bcg_date: '' };

  it('runs on a schedule that Cloudflare is given', () => {
    expect(cloudflareConfig({ mode: undefined, isPreview: false })).toMatchObject({
      worker: {
        triggers: expect.arrayContaining([{ type: 'scheduled', schedule: DAILY_SUMMARIES }]),
      },
    });
  });

  it('gives the current Fiscal Year what a Summary Regeneration gives on that Thai day', async () => {
    vi.setSystemTime('2025-12-09T16:50:00.000Z'); // 23:50 on 9 December in Thailand
    await givenDueAt9Months();
    await givenDueAt9Months({ rule_id: 'B', fiscal_year: 2568 });
    await givenDueAt9Months({ rule_id: 'C', fiscal_year: 2570 });
    const tab = await importer();
    await importFile(tab, children(2, pending));
    await importFile(tab, children(1, { birth: '2024-01-01' }), { path: '2569/2yr' });
    await importFile(tab, children(1, { birth: '2024-03-10' }), { path: '2568/1yr' });
    await importFile(tab, children(1, { birth: '2026-03-10' }), { path: '2570/1yr' });
    const pendingNow = async () =>
      ((await summariesSeenBy(tab))['1yr']!.all as { view2PendingCount: number }).view2PendingCount;
    expect(await pendingNow()).toBe(2);
    const stored = () =>
      env.DB.prepare('SELECT * FROM dashboard_summaries WHERE fiscal_year <> 2569').all();
    const otherYears = (await stored()).results;
    const [records, batches, events] = await everythingStored();

    vi.setSystemTime('2025-12-09T17:10:00.000Z'); // 00:10 on 10 December in Thailand
    await runDaily();

    expect(await pendingNow()).toBe(0);
    expect(otherYears).toHaveLength(10);
    expect((await stored()).results).toEqual(otherYears);
    // A run that succeeds writes no event
    expect((await everythingStored()).slice(0, 3)).toEqual([records, batches, events]);
    await expectUpToDate(tab);
  });

  it('moves to the new Fiscal Year on 1 October in Thailand', async () => {
    const tab = await importer();
    await importFile(tab, children(1));
    await importFile(tab, children(1), { path: '2570/1yr' });
    const computedAt = async () => {
      const { results } = await env.DB.prepare(
        'SELECT DISTINCT fiscal_year, computed_at FROM dashboard_summaries ORDER BY fiscal_year',
      ).all<{ computed_at: string }>();
      return results.map(({ computed_at }) => computed_at);
    };

    vi.setSystemTime('2026-09-30T16:59:59.000Z');
    await runDaily();
    expect(await computedAt()).toEqual(['2026-09-30T16:59:59.000Z', COMPUTED_AT]);

    vi.setSystemTime('2026-09-30T17:10:00.000Z');
    await runDaily();
    expect(await computedAt()).toEqual(['2026-09-30T16:59:59.000Z', '2026-09-30T17:10:00.000Z']);
  });

  it('counts an Import that commits just before it writes', async () => {
    const tab = await importer();
    await importFile(tab, [child()]);
    const other = await importer();
    const { bindings, happened } = interrupted(
      tab,
      () => importFile(other, [child({ hoscode: '06422' })]),
      1,
    );

    await runDaily(bindings);

    expect(happened()).toBe(true);
    expect(await yearOf1(tab)).toMatchObject({ total: 2 });
  });

  it.each([
    ['cannot be written', () => failWhen('INSERT ON dashboard_summaries', "NEW.period = '4'")],
    [
      'does not fit its schema',
      () => storedChild({ hoscode: '06422', pid: '9', fields: '{"hosname":5,"name":"เด็กลับ"}' }),
    ],
  ])('when a summary %s, keeps the previous ones and records the failure', async (_what, spoil) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await importFile(await importer(), children(2));
    await spoil();
    const [records, batches, events, summaries] = await everythingStored();

    vi.setSystemTime('2025-12-10T17:10:00.000Z');
    await expect(runDaily()).rejects.toThrow();

    const after = await everythingStored();
    expect([after[0], after[1], after[3]]).toEqual([records, batches, summaries]);
    expect(after[2]!.slice(0, -1)).toEqual(events);
    expect(after[2]!.at(-1)).toMatchObject({
      user_id: 'SYSTEM',
      email: 'Cron',
      action: 'regenerate_dashboard_summaries',
      details: '{"status":"failure","fiscal_year":2569}',
      timestamp: '2025-12-10T17:10:00.000Z',
      ip_address: null,
      user_agent: null,
    });
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls.map((call) => call.map(String)))).not.toContain('เด็กลับ');
  });
});

describe('saving Vaccine Rules', () => {
  /** Two stored children with BCG, and one rule that they do not pass: HBV. */
  async function givenYear(year: number) {
    await givenBcgRule({
      ...{ rule_id: `hbv-${year}`, fiscal_year: year, display_name: 'HBV' },
      ...{ required_fields: '["hbv1_date"]', metric_key: `hbv-${year}` },
    });
    const born = `${year - 543 - 1}-01-01`;
    await importFile(await importer(), children(2, { birth: born, bcg_date: born }), {
      path: `${year}/1yr`,
    });
  }
  const asBcg = async (year: number) =>
    (await rulesOf(year, '1yr')).map((rule) => ({ ...rule, required_fields: ['bcg_date'] }));
  const saveBcg = async (tab: Browser, year = 2569) =>
    tab.put(`/api/vaccine-rules/${year}/1yr`, { rules: await asBcg(year), deleted_rule_ids: [] });
  const passedIn = async (tab: Browser, year: number) =>
    (
      (await summariesSeenBy(tab, String(year)))['1yr']?.all as
        { view2Passed: number; view2ApplicableTotal: number } | undefined
    )?.view2Passed;

  it.each([
    ['the current Fiscal Year', 2569],
    ['a later one', 2571],
  ])('of %s writes the summaries of that Age Group with them', async (_what, year) => {
    await givenYear(year);
    const tab = await importer();
    await importFile(tab, children(1), { path: `${year}/2yr` });
    expect(await passedIn(tab, year)).toBe(0);
    const [records, batches] = await everythingStored();
    const elsewhere = (await summariesSeenBy(tab, String(year)))['2yr'];

    vi.setSystemTime('2025-12-09T19:00:00.000Z');
    expect((await saveBcg(tab, year)).status).toBe(204);

    expect(await passedIn(tab, year)).toBe(2);
    const { results } = await env.DB.prepare(
      `SELECT DISTINCT age_group, computed_at FROM dashboard_summaries ORDER BY age_group`,
    ).all();
    expect(results).toEqual([
      { age_group: '1yr', computed_at: '2025-12-09T19:00:00.000Z' },
      { age_group: '2yr', computed_at: COMPUTED_AT },
    ]);
    const written = await summariesSeenBy(tab, String(year));
    expect(written['2yr']).toEqual(elsewhere);
    expect((await everythingStored()).slice(0, 2)).toEqual([records, batches]);
    await regenerate(tab, year);
    expect(await summariesSeenBy(tab, String(year))).toEqual(written);
  });

  it('counts by the rules it adds, edits and deletes', async () => {
    await givenYear(2569);
    await givenBcgRule({ rule_id: 'gone', display_name: 'OPV' });
    const tab = await importer();
    const [hbv] = await rulesOf(2569, '1yr');
    const added = { rule_id: 'new', display_name: 'BCG', required_fields: ['bcg_date'] };
    const rules = [
      { ...hbv, is_active: false },
      { ...hbv, ...added, metric_key: undefined },
    ];

    const response = await tab.put('/api/vaccine-rules/2569/1yr', {
      rules,
      deleted_rule_ids: ['gone'],
    });

    expect(response.status, await response.text()).toBe(204);
    const all = (await summariesSeenBy(tab))['1yr']!.all as { view2Breakdown: { name: string }[] };
    expect(all.view2Breakdown.map(({ name }) => name)).toEqual(['BCG']);
    await expectUpToDate(tab);
  });

  it('of an earlier Fiscal Year leaves its summaries as they are', async () => {
    await givenYear(2568);
    const tab = await importer();
    const [, , , summaries] = await everythingStored();

    expect((await saveBcg(tab, 2568)).status).toBe(204);
    await tab.post('/api/vaccine-rules/2568/defaults', { replace: true });

    expect((await rulesOf(2568, '1yr')).length).toBeGreaterThan(1);
    expect((await everythingStored())[3]).toEqual(summaries);
  });

  it('of a whole Fiscal Year at once, as defaults or a copy, writes all its summaries', async () => {
    const tab = await importer();
    for (const [path, birth] of [
      ['2569/1yr', '2025-01-01'],
      ['2569/2yr', '2024-01-01'],
      ['2570/1yr', '2026-01-01'],
    ]) {
      await importFile(tab, children(2, { birth, bcg_date: birth }), { path });
    }
    const ruleCounts = async (years: string) =>
      Object.values(await summariesSeenBy(tab, years)).map(
        ({ all }) => (all as { view1Breakdown: unknown[] }).view1Breakdown.length > 0,
      );
    expect(await ruleCounts('2569')).toEqual([false, false]);

    const seeded = await tab.post('/api/vaccine-rules/2569/defaults', { replace: false });
    expect(seeded.status).toBe(204);
    expect(await ruleCounts('2569')).toEqual([true, true]);
    expect(await ruleCounts('2570')).toEqual([false]);
    await expectUpToDate(tab);

    const cloned = await tab.post('/api/vaccine-rules/2570/clone', { from: 2569 });
    expect(cloned.status).toBe(204);
    expect(await ruleCounts('2570')).toEqual([true]);
  });

  it('counts an Import that commits just before it writes, and is recorded once', async () => {
    await givenYear(2569);
    const tab = await importer();
    const other = await importer();
    const { slow, happened } = interrupted(tab, () =>
      importFile(other, [child({ hoscode: '06422' })]),
    );

    expect((await saveBcg(slow)).status).toBe(204);

    expect(happened()).toBe(true);
    expect(await yearOf1(tab)).toMatchObject({ total: 3, view2Passed: 3 });
    expect(await eventsOf('batch_save_rules')).toHaveLength(1);
    await expectUpToDate(tab);
  });

  it('writes no summary when the rules changed just before it', async () => {
    await givenYear(2569);
    const tab = await importer();
    const other = await importer();
    const [, , , summaries] = await everythingStored();
    const { slow } = interrupted(tab, () =>
      env.DB.prepare("UPDATE vaccine_rules SET note = 'synthetic'").run(),
    );

    const response = await saveBcg(slow);

    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('RULES_CHANGED');
    expect((await everythingStored())[3]).toEqual(summaries);
    expect(await passedIn(other, 2569)).toBe(0);
  });
});

describe('all or nothing', () => {
  /** Everything that writes summaries, on two stored Batches of which the second can be undone. */
  async function writers() {
    await givenBcgRule();
    const rules = await rulesOf(2569, '1yr');
    const tab = await importer();
    await importFile(tab, children(2));
    const { batch_id } = await importFile(tab, children(1, {}, 51));
    const file = children(1, {}, 61);
    const { fingerprint, progress, required_confirmations } = await preflight(tab, file);
    const typed = { existing_children: required_confirmations!.existing_children! };
    return {
      Import: () => sendConfirmation(tab, file, { fingerprint, progress, ...typed }),
      'Import Undo': () => sendUndo(tab, batch_id),
      'Summary Regeneration': () => sendRegeneration(tab),
      'saving of Vaccine Rules': () => tab.put('/api/vaccine-rules/2569/1yr', { rules }),
    };
  }
  const WRITERS = [
    ...(['Import', 'Import Undo', 'Summary Regeneration'] as const),
    'saving of Vaccine Rules' as const,
  ];
  const rulesStored = async () =>
    (await env.DB.prepare('SELECT * FROM vaccine_rules ORDER BY rowid').all()).results;

  it.each(WRITERS)('when a summary cannot be written, the %s leaves no trace', async (name) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = (await writers())[name];
    const before = [await everythingStored(), await rulesStored()];
    await failWhen('INSERT ON dashboard_summaries', "NEW.period = '4'");

    expect((await write()).status).toBe(500);
    expect([await everythingStored(), await rulesStored()]).toEqual(before);
  });

  it.each(WRITERS)(
    'when a summary does not fit its schema, the %s writes nothing',
    async (name) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const write = (await writers())[name];
      // No Import can store this: the name of a Facility that is no text
      await storedChild({ hoscode: '06422', pid: '9', fields: '{"hosname":5}' });
      const before = [await everythingStored(), await rulesStored()];

      expect((await write()).status).toBe(500);

      expect(JSON.stringify(log.mock.calls.map((call) => call.map(String)))).toContain('hosname');
      expect([await everythingStored(), await rulesStored()]).toEqual(before);
    },
  );

  it('when a Vaccine Rule cannot be written, saving the rules changes no summary', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = (await writers())['saving of Vaccine Rules'];
    const before = [await everythingStored(), await rulesStored()];
    await failWhen('INSERT ON vaccine_rules');

    expect((await write()).status).toBe(500);
    expect([await everythingStored(), await rulesStored()]).toEqual(before);
  });
});
