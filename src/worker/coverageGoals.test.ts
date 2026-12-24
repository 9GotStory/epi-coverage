/** Issue #242 — reading Coverage Goals over HTTP. All data is synthetic. */
import { coverageGoalsAnswerSchema } from '@shared/coverageGoals';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetAccounts } from './test/accounts';
import { browser, signedInAs } from './test/signIn';

/** Staff write Coverage Goals straight to the database: there is no screen for it. */
const givenGoal = (values: string) =>
  env.DB.prepare(
    `INSERT INTO coverage_goals (fiscal_year, quarter, view, vaccine_group, percent) VALUES ${values}`,
  ).run();

beforeEach(async () => {
  await resetAccounts();
  await env.DB.prepare('DELETE FROM coverage_goals').run();
});

describe('GET /api/coverage-goals', () => {
  it('lists every Coverage Goal to a visitor who is not signed in', async () => {
    await givenGoal(
      "(NULL, 4, NULL, NULL, 90), (2569, 4, 2, NULL, 92.5), (2569, 1, NULL, 'mmr', 0)",
    );

    const response = await browser().get('/api/coverage-goals');

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(coverageGoalsAnswerSchema.safeParse(body).success).toBe(true);
    const { goals } = body as { goals: unknown[] };
    expect(goals).toHaveLength(3);
    expect(goals).toEqual(
      expect.arrayContaining([
        { fiscal_year: null, quarter: 4, view: null, vaccine_group: null, percent: 90 },
        { fiscal_year: 2569, quarter: 4, view: 2, vaccine_group: null, percent: 92.5 },
        { fiscal_year: 2569, quarter: 1, view: null, vaccine_group: 'mmr', percent: 0 },
      ]),
    );
  });

  it('answers no goals when none is set, and does not make one up', async () => {
    const response = await browser().get('/api/coverage-goals');
    expect(await response.json()).toEqual({ goals: [] });
  });

  it('answers a browser whose Session has ended too: the page is public', async () => {
    const tab = await signedInAs({ status: 'rejected' });
    expect((await tab.get('/api/coverage-goals')).status).toBe(200);
  });
});

describe('what can be stored as a Coverage Goal', () => {
  it.each([
    ['a percentage that is no number', "(NULL, 4, NULL, NULL, 'ร้อยละ 95')"],
    ['no percentage', '(NULL, 4, NULL, NULL, NULL)'],
    ['more than 100 percent', '(NULL, 4, NULL, NULL, 900)'],
    ['a quarter that does not exist', '(NULL, 5, NULL, NULL, 90)'],
    ['a Fiscal Year of the Gregorian calendar', '(2026, 4, NULL, NULL, 90)'],
    ['a vaccine group with a space around it', "(NULL, 4, NULL, ' mmr', 90)"],
    ['a goal for a view and a vaccine at once', "(NULL, 4, 2, 'mmr', 90)"],
    ['a view that does not exist', '(NULL, 4, 3, NULL, 90)'],
    ['a second goal for the same thing', '(NULL, 4, NULL, NULL, 90), (NULL, 4, NULL, NULL, 95)'],
  ])('not %s', async (_what, values) => {
    await expect(givenGoal(values)).rejects.toThrow();
    const response = await browser().get('/api/coverage-goals');
    expect(await response.json()).toEqual({ goals: [] });
  });
});
