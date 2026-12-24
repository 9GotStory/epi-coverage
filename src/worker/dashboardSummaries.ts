import {
  type DashboardSummariesAnswer,
  dashboardSummarySchema,
  districtSummarySchema,
  summariesRequestSchema,
  type SummaryYearsAnswer,
} from '@shared/dashboardSummaries';
import type { RuleAgeGroup } from '@shared/vaccineRules';
import { Hono } from 'hono';
import { sessionEnded } from './access';
import type { AppEnv } from './env';
import { readSession } from './session';

/** Public, except for the Facility Breakdown (ADR-0014). */
export const dashboardSummaries = new Hono<AppEnv>();

type SummaryRow = {
  age_group: RuleAgeGroup;
  fiscal_year: number;
  computed_at: string;
  summary: string;
};

dashboardSummaries.get('/', async (c) => {
  const user = await readSession(c);
  // The page believes that it is signed in, so it must not get the public answer without a word
  if (user === 'ended') return sessionEnded(c);

  const request = summariesRequestSchema.safeParse(c.req.query());
  if (!request.success) {
    const message = 'The request must name Fiscal Years and, if any, a period that exists.';
    return c.json({ error: { code: 'INVALID_SUMMARIES_REQUEST', message } }, 400);
  }
  const { fiscal_years, period } = request.data;
  const { results } = await c.env.DB.prepare(
    `SELECT age_group, fiscal_year, computed_at, summary FROM dashboard_summaries
     WHERE period = ? AND fiscal_year IN (SELECT value FROM json_each(?))
     ORDER BY fiscal_year, age_group`,
  )
    .bind(period, JSON.stringify(fiscal_years))
    .all<SummaryRow>();

  // A schema passes on only the fields it names, so what is not known to be public stays here
  const visible = user ? dashboardSummarySchema : districtSummarySchema;
  return c.json<DashboardSummariesAnswer>({
    summaries: results.map((row) => ({ ...row, summary: visible.parse(JSON.parse(row.summary)) })),
  });
});

dashboardSummaries.get('/years', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT age_group, fiscal_year FROM dashboard_summaries WHERE period = 'all' ORDER BY fiscal_year`,
  ).all<Pick<SummaryRow, 'age_group' | 'fiscal_year'>>();
  const years: SummaryYearsAnswer['years'] = { '1yr': [], '2yr': [], '3yr': [], '5yr': [] };
  for (const { age_group, fiscal_year } of results) years[age_group].push(fiscal_year);
  return c.json<SummaryYearsAnswer>({ years });
});
