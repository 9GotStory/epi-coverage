import type { FiscalYearsAnswer } from '@shared/fiscalYears';
import { thaiCalendarDay, thaiFiscalYear } from '@shared/vaccine/calendarDay';
import { Hono } from 'hono';
import type { AppEnv } from './env';

/** Public, as on the GAS backend. */
export const fiscalYears = new Hono<AppEnv>();

/** A year with Vaccine Rules counts, so that rules can be prepared before the first Import. */
fiscalYears.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ? AS fiscal_year
     UNION SELECT fiscal_year FROM epi_records WHERE is_active = 1
     UNION SELECT fiscal_year FROM vaccine_rules
     ORDER BY fiscal_year DESC`,
  )
    .bind(thaiFiscalYear(thaiCalendarDay(new Date())))
    .all<{ fiscal_year: number }>();
  return c.json<FiscalYearsAnswer>({ fiscal_years: results.map((row) => row.fiscal_year) });
});
