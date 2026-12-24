import { z } from './zod';

/**
 * A Coverage Goal (`CONTEXT.md` §55). It names a view, a vaccine or neither; `null` means the goal is
 * not limited to one.
 */
export const coverageGoalSchema = z.object({
  /** In the Buddhist Era. */
  fiscal_year: z.int().nullable(),
  quarter: z.int().min(1).max(4),
  view: z.union([z.literal(1), z.literal(2)]).nullable(),
  vaccine_group: z.string().nullable(),
  percent: z.number(),
});

export type CoverageGoal = z.infer<typeof coverageGoalSchema>;

/** `GET /api/coverage-goals`. */
export const coverageGoalsAnswerSchema = z.object({ goals: z.array(coverageGoalSchema) });

export type CoverageGoalsAnswer = z.infer<typeof coverageGoalsAnswerSchema>;
