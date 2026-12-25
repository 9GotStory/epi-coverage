import type { FiscalYearsAnswer } from '@shared/fiscalYears';
import { thaiCalendarDay, thaiFiscalYear } from '@shared/vaccine/calendarDay';
import { Hono } from 'hono';
import type { AppEnv } from './env';

/** Public, like the pages that let a visitor choose a year. */
export const fiscalYears = new Hono<AppEnv>();

/**
 * The Fiscal Years this system knows, newest first. A year with Vaccine Rules counts, so that rules can be
 * prepared before the first Import.
 */
export async function selectableFiscalYears(db: D1Database): Promise<number[]> {
  const { results } = await db
    .prepare(
      `SELECT ? AS fiscal_year
     UNION SELECT fiscal_year FROM epi_records WHERE is_active = 1
     UNION SELECT fiscal_year FROM vaccine_rules
     ORDER BY fiscal_year DESC`,
    )
    .bind(thaiFiscalYear(thaiCalendarDay(new Date())))
    .all<{ fiscal_year: number }>();
  return results.map((row) => row.fiscal_year);
}

fiscalYears.get('/', async (c) =>
  c.json<FiscalYearsAnswer>({ fiscal_years: await selectableFiscalYears(c.env.DB) }),
);
