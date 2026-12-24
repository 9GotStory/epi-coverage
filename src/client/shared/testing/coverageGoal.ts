import type { CoverageGoal } from '@shared/coverageGoals';

/** A synthetic Coverage Goal: for quarter 4 (the whole year) and nothing narrower unless a test says so. */
export const goal = (overrides: Partial<CoverageGoal> & { percent: number }): CoverageGoal => ({
  fiscal_year: null,
  quarter: 4,
  view: null,
  vaccine_group: null,
  ...overrides,
});
