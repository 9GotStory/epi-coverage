import type { SummaryPeriod } from '../dashboardSummaries';

/** The first and the last birthday of each period. Those from October on are in the year before. */
const PERIODS: Record<SummaryPeriod, [start: string, end: string]> = {
  all: ['10-01', '09-30'],
  1: ['10-01', '12-31'],
  2: ['01-01', '03-31'],
  3: ['04-01', '06-30'],
  4: ['07-01', '09-30'],
};

/**
 * The Cohort Birth Range (`CONTEXT.md` §46) of an Age Group and Fiscal Year, or the part of it that one
 * quarter reports on: `yyyy-MM-dd`, both inclusive.
 */
export function cohortBirthRange(fiscalYear: number, age: number, period: SummaryPeriod = 'all') {
  const endYear = fiscalYear - 543 - age;
  const inRange = (day: string) => `${day >= '10-01' ? endYear - 1 : endYear}-${day}`;
  const [start, end] = PERIODS[period];
  return { start: inRange(start), end: inRange(end) };
}
