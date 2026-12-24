import type { CoverageGoal, CoverageGoalsAnswer } from '@shared/coverageGoals';
import { Hono } from 'hono';
import type { AppEnv } from './env';

/** Public, as the Summary Dashboard is (ADR-0014). */
export const coverageGoals = new Hono<AppEnv>();

coverageGoals.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT fiscal_year, quarter, view, vaccine_group, percent FROM coverage_goals',
  ).all<CoverageGoal>();
  return c.json<CoverageGoalsAnswer>({ goals: results });
});
