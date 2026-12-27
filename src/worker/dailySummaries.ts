import { thaiCalendarDay, thaiFiscalYear } from '@shared/vaccine/calendarDay';
import { backgroundEvent, SYSTEM } from './auditLog';
import { regenerate } from './summaries';

/**
 * The Cron Trigger, as in cloudflare.config.ts: every day at 00:10 in Thailand. The result of a child can change
 * with the calendar day, so the summaries of the day before no longer match the records pages.
 */
export const DAILY_SUMMARIES = '10 17 * * *';

/**
 * The daily Summary Regeneration of the current Fiscal Year. Earlier years stay as they were reported. Only a
 * failure is written to the Audit Log.
 */
export async function regenerateOnSchedule({ DB: db }: Cloudflare.Env) {
  const now = new Date();
  const fiscal_year = thaiFiscalYear(thaiCalendarDay(now));
  try {
    await regenerate(db, fiscal_year);
  } catch (error) {
    console.error('Daily Summary Regeneration failed', error);
    await backgroundEvent(
      db,
      SYSTEM,
      crypto.randomUUID(),
      'regenerate_dashboard_summaries',
      JSON.stringify({ status: 'failure', fiscal_year }),
      now,
    ).run();
    throw error;
  }
}
