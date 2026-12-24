import {
  calendarDay,
  fullMonthsBetween,
  thaiCalendarDay,
  thaiFiscalYear,
} from '@shared/vaccine/calendarDay';
import type { SummaryPeriod } from '@shared/dashboardSummaries';
import { cohortBirthRange } from '@shared/vaccine/cohortBirthRange';
import { isValid } from 'date-fns';

/** By the calendar day in Thailand, as the Worker reckons it, whatever the time zone of the browser. */
export function getCurrentFiscalYear(): number {
  return thaiFiscalYear(thaiCalendarDay(new Date()));
}

/**
 * Issue #267: the rule engine's count of full months, so the age and the result never disagree.
 * @param evaluationDay the Thai calendar day (`yyyy-MM-dd`) the caller also passes to the engine
 */
export function formatAgeStr(
  birth: Date | string | null | undefined,
  evaluationDay: string,
): string {
  const birthDay = calendarDay(birth);
  if (!birthDay) return '-';
  const totalMonths = fullMonthsBetween(birthDay, evaluationDay);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;

  if (years === 0) {
    return `${months} เดือน`;
  }

  return `${years} ปี ${months > 0 ? `${months} ด.` : ''}`.trim();
}

/** A calendar day, shown as that same day on any machine. A timestamp is shown as its Thai calendar day. */
export function formatDateStr(dateStr: Date | string | null | undefined): string {
  const day = calendarDay(dateStr);
  if (!day) return '-';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDateTimeStr(dateStr: Date | string | null | undefined): string {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  if (!isValid(date)) return '-';
  return (
    date.toLocaleString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' น.'
  );
}

/** The births that a whole Fiscal Year (`'all'`) or one quarter (1–4) reports on, as moments in UTC. */
export function getBirthDateRangeForQuarter(
  fiscalYear: number,
  quarter: number | 'all',
  targetAge: number = 1,
): { start: Date; end: Date } {
  const { start, end } = cohortBirthRange(fiscalYear, targetAge, String(quarter) as SummaryPeriod);
  return { start: new Date(start), end: new Date(`${end}T23:59:59.999Z`) };
}
