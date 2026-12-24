import {
  type DashboardSummariesAnswer,
  dashboardSummarySchema,
  districtSummarySchema,
  summariesRequestSchema,
  type SummaryRegeneration,
  type SummaryYearsAnswer,
} from '@shared/dashboardSummaries';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { type RuleAgeGroup, ruleAgeGroupSchema } from '@shared/vaccineRules';
import { type Context, Hono } from 'hono';
import { requireAdmin, requireUser, sessionEnded } from './access';
import { yearOf } from './address';
import { auditEvent } from './auditLog';
import type { AppEnv } from './env';
import { readSession } from './session';
import {
  replaceSummaries,
  selectRecords,
  summarize,
  type SummaryRow as ComputedRow,
  whileUnchanged,
} from './summaries';
import { scopeOf } from './vaccineRules';

/** Reading is public, except for the Facility Breakdown (ADR-0014). No route takes numbers from a client. */
export const dashboardSummaries = new Hono<AppEnv>();

type SummaryRow = {
  age_group: RuleAgeGroup;
  fiscal_year: number;
  computed_at: string;
  summary: string;
};

const invalidRequest = (c: Context<AppEnv>, message: string) =>
  c.json({ error: { code: 'INVALID_SUMMARIES_REQUEST', message } }, 400);

dashboardSummaries.get('/', async (c) => {
  const user = await readSession(c);
  // The page believes that it is signed in, so it must not get the public answer without a word
  if (user === 'ended') return sessionEnded(c);

  const request = summariesRequestSchema.safeParse(c.req.query());
  if (!request.success) {
    return invalidRequest(
      c,
      'The request must name Fiscal Years and, if any, a period that exists.',
    );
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

/** Computes the summaries of a Fiscal Year again from the stored records, and writes them all or none. */
const regenerate = (c: Context<AppEnv>, fiscal_year: number): Promise<SummaryRegeneration> => {
  const scope = scopeOf(fiscal_year);
  return whileUnchanged(c, scope, async (unchanged) => {
    const now = new Date(); // one evaluation date for every Age Group
    const rows: ComputedRow[] = [];
    for (const age_group of ruleAgeGroupSchema.options) {
      const group = { fiscal_year, age_group };
      const active = await selectRecords(c, group, { sql: 'is_active = 1', params: [] });
      rows.push(...(await summarize(c, group, active, now)));
    }
    const hasRows = (ageGroup: RuleAgeGroup) => rows.some((row) => row.age_group === ageGroup);
    const age_groups = ruleAgeGroupSchema.options.filter(hasRows);
    const empty = ruleAgeGroupSchema.options.filter((ageGroup) => !hasRows(ageGroup));

    const [event] = await c.env.DB.batch([
      auditEvent(
        c,
        c.var.user,
        'regenerate_dashboard_summaries',
        `Regenerated the Dashboard Summaries of fiscal_year=${fiscal_year}, ` +
          `evaluated on ${thaiCalendarDay(now)}; computed [${age_groups.join(', ')}]; ` +
          `without Active Records [${empty.join(', ')}]`,
        now,
        unchanged,
      ),
      ...replaceSummaries(c, scope, rows, now, unchanged),
    ]);
    if (event!.meta.changes === 0) throw new Error('Records or Vaccine Rules changed meanwhile');
    return { fiscal_year, age_groups, computed_at: now.toISOString() };
  });
};

dashboardSummaries.post('/:fiscalYear/regenerate', requireUser, requireAdmin, async (c) => {
  const fiscalYear = yearOf(c);
  if (!fiscalYear.success) return invalidRequest(c, 'No such Fiscal Year.');
  return c.json<SummaryRegeneration>(await regenerate(c, fiscalYear.data));
});
