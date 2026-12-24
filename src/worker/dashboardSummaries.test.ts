/**
 * Issue #251 — reading Dashboard Summaries over HTTP, and who gets the Facility Breakdown (ADR-0014).
 * All data is synthetic: aggregates of children who do not exist.
 */
import {
  dashboardSummariesAnswerSchema,
  summaryYearsAnswerSchema,
} from '@shared/dashboardSummaries';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { givenSession, givenUser, resetAccounts } from './test/accounts';
import { type Browser, browser, signedInAs } from './test/signIn';
import { codeOf } from './test/vaccineRules';

const facilityBreakdown = {
  facilityBreakdownV1: [
    { hoscode: '00001', hosname: 'รพ.สต.ทดสอบหนึ่ง', total: 12, passed: 9, coverage: 75 },
  ],
  facilityBreakdownV2: [
    { hoscode: '00001', hosname: 'รพ.สต.ทดสอบหนึ่ง', total: 3, passed: 2, coverage: 66.7 },
    { hoscode: '07002', hosname: 'รพ.สต.ทดสอบสอง', total: 4, passed: 4, coverage: 100 },
  ],
};
/** Every field that is public. */
const district = {
  total: 7,
  view1Coverage: 75,
  view1PassedDoses: 9,
  view1TotalDoses: 12,
  view1UnknownDoses: 0,
  view1ReviewDoses: 0,
  view1Breakdown: [
    {
      name: 'BCG',
      passed: 7,
      total: 7,
      coverage: 100,
      metric_key: 'bcg',
      vaccine_group: 'BCG',
    },
    { name: 'ไม่ผ่านเกณฑ์ HDC', passed: 0, total: 1, coverage: 0, category: 'hdc_verdict' },
  ],
  view2Coverage: 85.7,
  view2Passed: 6,
  view2ApplicableTotal: 7,
  view2PendingCount: 0,
  view2NotEvaluableCount: 0,
  view2ReviewCount: 0,
  view2Breakdown: [{ name: 'BCG', passed: 7, total: 7, coverage: 100 }],
};
const COMPUTED_AT = '2026-11-01T00:00:00.000Z';

const givenSummary = (overrides: Record<string, unknown> = {}) => {
  const { summary, ...scope } = {
    age_group: '1yr',
    fiscal_year: 2569,
    period: 'all',
    summary: { ...district, ...facilityBreakdown } as unknown,
    ...overrides,
  };
  return env.DB.prepare(
    `INSERT INTO dashboard_summaries (age_group, fiscal_year, period, summary, computed_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(
      ...Object.values(scope),
      typeof summary === 'string' ? summary : JSON.stringify(summary),
      COMPUTED_AT,
    )
    .run();
};

const summariesSeenBy = async (tab: Browser, query = 'fiscal_years=2569') => {
  const response = await tab.get(`/api/dashboard-summaries?${query}`);
  expect(response.status, await response.clone().text()).toBe(200);
  const body = (await response.json()) as { summaries: { summary: object }[] };
  expect(dashboardSummariesAnswerSchema.safeParse(body).success).toBe(true);
  return body.summaries as {
    age_group: string;
    fiscal_year: number;
    computed_at: string;
    summary: Record<string, unknown>;
  }[];
};

const yearsSeen = async (tab = browser()) => {
  const response = await tab.get('/api/dashboard-summaries/years');
  expect(response.status).toBe(200);
  return summaryYearsAnswerSchema.parse(await response.json()).years;
};

beforeEach(async () => {
  await resetAccounts();
  await env.DB.prepare('DELETE FROM dashboard_summaries').run();
});

/** Every way the pages read summaries: a whole year, a quarter, several years. */
const READS = ['fiscal_years=2569', 'fiscal_years=2569&period=1', 'fiscal_years=2568,2569'];

describe('who gets the Facility Breakdown', () => {
  beforeEach(async () => {
    await givenSummary();
    await givenSummary({ period: '1' });
    await givenSummary({ age_group: '2yr', fiscal_year: 2568 });
  });

  it.each(READS)('not a visitor, who gets every other field (%s)', async (query) => {
    const summaries = await summariesSeenBy(browser(), query);
    expect(summaries.length).toBeGreaterThan(0);
    for (const { summary } of summaries) expect(summary).toEqual(district);
  });

  it('a visitor does not get a field that nobody has said is public', async () => {
    await givenSummary({
      fiscal_year: 2567,
      summary: { ...district, facilityBreakdownV3: [{ hoscode: '00001', total: 1 }] },
    });
    const [found] = await summariesSeenBy(browser(), 'fiscal_years=2567');
    expect(found!.summary).toEqual(district);
  });

  it.each([
    ['user', '00001'],
    ['admin', '06422'],
    ['superadmin', '00588'],
    ['not-a-role', '00001'],
  ])('a signed-in %s of %s, for every Facility', async (role, hoscode) => {
    const tab = await signedInAs({ role, hoscode });
    for (const query of READS) {
      const summaries = await summariesSeenBy(tab, query);
      expect(summaries.length).toBeGreaterThan(0);
      for (const { summary } of summaries) {
        expect(summary).toEqual({ ...district, ...facilityBreakdown });
      }
    }
  });

  it.each([
    ['is waiting for approval', { status: 'pending' }, {}],
    ['was rejected', { status: 'rejected' }, {}],
    ['has an expired Session', {}, { expiresInMs: -1 }],
  ])('nobody whose account or Session %s: a Session End', async (_why, account, session) => {
    for (const query of READS) {
      await resetAccounts();
      const { id } = await givenUser(account);
      const [name, value] = (await givenSession(id, session)).split('=');
      const tab = browser();
      tab.cookies.set(name!, value!);

      const response = await tab.get(`/api/dashboard-summaries?${query}`);

      expect(response.status).toBe(401);
      const body = await response.text();
      expect(JSON.parse(body)).toMatchObject({ error: { code: 'SESSION_ENDED' } });
      expect(body).not.toMatch(/00001|07002|facilityBreakdown|summaries/);
      // The refused Session is gone, so the browser is a visitor from now on
      expect((await summariesSeenBy(tab, query))[0]!.summary).toEqual(district);
    }
  });

  it.each(READS)('nobody with a Session that the Worker does not know (%s)', async (query) => {
    const { id } = await givenUser({});
    const [name, value] = (await givenSession(id)).split('=');
    await env.DB.prepare('DELETE FROM sessions').run();
    const tab = browser();
    tab.cookies.set(name!, value!);

    const response = await tab.get(`/api/dashboard-summaries?${query}`);

    expect(response.status).toBe(401);
    expect(await response.text()).not.toMatch(/00001|07002|facilityBreakdown|summaries/);
  });
});

describe('GET /api/dashboard-summaries', () => {
  it('answers one summary per Age Group and Fiscal Year, for exactly the period asked', async () => {
    const periods = ['all', '1', '2', '3', '4'];
    for (const [total, period] of periods.entries()) {
      await givenSummary({ period, summary: { ...district, total } });
    }
    for (const [total, period] of periods.entries()) {
      const summaries = await summariesSeenBy(browser(), `fiscal_years=2569&period=${period}`);
      expect(summaries.map(({ summary }) => summary.total)).toEqual([total]);
    }
    expect((await summariesSeenBy(browser()))[0]).toEqual({
      age_group: '1yr',
      fiscal_year: 2569,
      computed_at: COMPUTED_AT,
      summary: { ...district, total: 0 },
    });
  });

  it('answers several years at once, and no year that was not asked for', async () => {
    await givenSummary({ fiscal_year: 2569 });
    await givenSummary({ fiscal_year: 2569, age_group: '5yr' });
    await givenSummary({ fiscal_year: 2567 });
    await givenSummary({ fiscal_year: 2568 });

    const summaries = await summariesSeenBy(browser(), 'fiscal_years=2569,2567,2566');

    expect(summaries.map((row) => [row.fiscal_year, row.age_group])).toEqual([
      [2567, '1yr'],
      [2569, '1yr'],
      [2569, '5yr'],
    ]);
  });

  it('leaves out an Age Group without a summary, and keeps a real zero', async () => {
    const zero = { total: 0, view2Coverage: 0, view2Passed: 0 };
    await givenSummary({ age_group: '3yr', summary: zero });

    const summaries = await summariesSeenBy(browser());

    expect(summaries.map(({ age_group, summary }) => [age_group, summary])).toEqual([
      ['3yr', zero],
    ]);
    expect(await summariesSeenBy(browser(), 'fiscal_years=2570')).toEqual([]);
  });

  it('answers an older summary without the fields it never had, and makes none up', async () => {
    const older = { total: 10, view2Coverage: 55.5, view2Passed: 5 };
    await givenSummary({ summary: older });
    expect((await summariesSeenBy(browser()))[0]!.summary).toEqual(older);
    expect((await summariesSeenBy(await signedInAs({})))[0]!.summary).toEqual(older);
  });

  it.each([
    '',
    'fiscal_years=',
    'fiscal_years=2026',
    'fiscal_years=2569,abc',
    'fiscal_years=2569&period=5',
    'fiscal_years=2569&period=',
  ])('refuses the request "%s"', async (query) => {
    const response = await browser().get(`/api/dashboard-summaries?${query}`);
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_SUMMARIES_REQUEST');
  });
});

describe('GET /api/dashboard-summaries/years', () => {
  it('tells a visitor the years of each Age Group with a whole-year summary, oldest first', async () => {
    await givenSummary({ fiscal_year: 2568 });
    await givenSummary({ fiscal_year: 2566 });
    await givenSummary({ fiscal_year: 2567, age_group: '2yr' });
    await givenSummary({ fiscal_year: 2569, period: '1' });

    expect(await yearsSeen()).toEqual({ '1yr': [2566, 2568], '2yr': [2567], '3yr': [], '5yr': [] });
  });

  it('answers a browser whose Session has ended too: it holds nothing about a Facility', async () => {
    expect(await yearsSeen(await signedInAs({ status: 'rejected' }))).toEqual({
      '1yr': [],
      '2yr': [],
      '3yr': [],
      '5yr': [],
    });
  });
});

describe('what can be stored as a Dashboard Summary', () => {
  const base = { total: 10, view2Coverage: 55.5, view2Passed: 5 };
  it.each([
    ['text that is no JSON', { summary: '{not-valid-json' }],
    ['no object', { summary: [] }],
    ['an empty object', { summary: {} }],
    ['a summary without its total', { summary: { ...base, total: undefined } }],
    ['a summary without its View 2 coverage', { summary: { ...base, view2Coverage: undefined } }],
    ['a summary without who passed View 2', { summary: { ...base, view2Passed: undefined } }],
    ['a total that is no number', { summary: { ...base, total: 'ไม่ใช่ตัวเลข' } }],
    ['a coverage that is no number', { summary: { ...base, view2Coverage: 'N/A' } }],
    ['nothing in place of a number', { summary: { ...base, view2Passed: null } }],
    ['a period that does not exist', { period: '5' }],
    ['a Fiscal Year of the Gregorian calendar', { fiscal_year: 2026 }],
    ['an Age Group that does not exist', { age_group: '4yr' }],
  ])('not %s, so its year is not offered', async (_what, overrides) => {
    await expect(givenSummary(overrides)).rejects.toThrow();
    expect(Object.values(await yearsSeen()).flat()).toEqual([]);
  });

  it('not two summaries of the same Age Group, Fiscal Year and period', async () => {
    await givenSummary();
    await expect(givenSummary()).rejects.toThrow();
  });
});
