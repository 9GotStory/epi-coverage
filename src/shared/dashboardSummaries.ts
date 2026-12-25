import { fiscalYearSchema, ruleAgeGroupSchema } from './vaccineRules.ts';
import { z } from './zod.ts';

/** The whole Fiscal Year, or one quarter of it. */
export const summaryPeriodSchema = z.enum(['all', '1', '2', '3', '4']);

export type SummaryPeriod = z.infer<typeof summaryPeriodSchema>;

const vaccineBreakdownEntrySchema = z.object({
  name: z.string(),
  passed: z.number(),
  total: z.number(),
  coverage: z.number(),
  /** Issue #26 (Decision E): what joins Fiscal Years. Absent in older summaries and for an ambiguous name. */
  metric_key: z.string().optional(),
  vaccine_group: z.string().optional(),
  /**
   * Issue #97: a bucket of HDC's own verdicts, not a vaccine: never joined by `metric_key` and never counted
   * as a vaccine. Only summaries computed before Issue #101 have it.
   */
  category: z.literal('hdc_verdict').optional(),
});

export type VaccineBreakdownEntry = z.infer<typeof vaccineBreakdownEntrySchema>;

const facilityBreakdownEntrySchema = z.object({
  /** Text: it may have leading zeroes. */
  hoscode: z.string(),
  hosname: z.string(),
  total: z.number(),
  passed: z.number(),
  coverage: z.number(),
});

export type FacilityBreakdownEntry = z.infer<typeof facilityBreakdownEntrySchema>;

/**
 * The part of a Dashboard Summary (`CONTEXT.md` §44) that is public. A visitor who is not signed in gets
 * exactly these fields, so one that says anything about a single Facility must never be added here (ADR-0014).
 *
 * Only `total`, `view2Coverage` and `view2Passed` are in every summary. Each other field is absent in summaries
 * computed before it existed, and an absent one is unknown, not 0.
 */
export const districtSummarySchema = z.object({
  total: z.number(),

  view1Coverage: z.number().optional(),
  view1PassedDoses: z.number().optional(),
  view1TotalDoses: z.number().optional(),
  view1UnknownDoses: z.number().optional(),
  /** Issue #102: doses left out of the View 1 denominator because of a date warning (ตรวจสอบประวัติ). */
  view1ReviewDoses: z.number().optional(),
  view1Breakdown: z.array(vaccineBreakdownEntrySchema).optional(),

  view2Coverage: z.number(),
  view2Passed: z.number(),
  /** Issue #23: the View 2 denominator. */
  view2ApplicableTotal: z.number().optional(),
  view2PendingCount: z.number().optional(),
  /** Issue #89: children for whom a required rule cannot be evaluated from the source columns. */
  view2NotEvaluableCount: z.number().optional(),
  /** Issue #102: children whose only problem is a date warning (ตรวจสอบประวัติ). */
  view2ReviewCount: z.number().optional(),
  view2Breakdown: z.array(vaccineBreakdownEntrySchema).optional(),
});

/** A whole Dashboard Summary, with the Facility Breakdown (`CONTEXT.md` §57) of each view. */
export const dashboardSummarySchema = districtSummarySchema.extend({
  facilityBreakdownV1: z.array(facilityBreakdownEntrySchema).optional(),
  facilityBreakdownV2: z.array(facilityBreakdownEntrySchema).optional(),
});

export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;

/** `GET /api/dashboard-summaries?fiscal_years=2568,2569&period=all`. */
export const summariesRequestSchema = z.object({
  fiscal_years: z
    .string()
    .transform((years) => years.split(',').map(Number))
    .pipe(z.array(fiscalYearSchema)),
  period: summaryPeriodSchema.default('all'),
});

/** An Age Group without a summary for a Fiscal Year and period is absent. */
export const dashboardSummariesAnswerSchema = z.object({
  summaries: z.array(
    z.object({
      age_group: ruleAgeGroupSchema,
      fiscal_year: fiscalYearSchema,
      computed_at: z.string(),
      /** The Facility Breakdown is there only for a signed-in User. */
      summary: dashboardSummarySchema,
    }),
  ),
});

export type DashboardSummariesAnswer = z.infer<typeof dashboardSummariesAnswerSchema>;

/** `GET /api/dashboard-summaries/years`: the years with a whole-year summary, oldest first. */
export const summaryYearsAnswerSchema = z.object({
  years: z.record(ruleAgeGroupSchema, z.array(fiscalYearSchema)),
});

export type SummaryYearsAnswer = z.infer<typeof summaryYearsAnswerSchema>;

/** `POST /api/dashboard-summaries/:fiscalYear/regenerate`: what a Summary Regeneration (`CONTEXT.md` §45) wrote. */
export const summaryRegenerationSchema = z.object({
  fiscal_year: fiscalYearSchema,
  /** Those that have summaries now. The others have no Active Records, and so no summary either. */
  age_groups: z.array(ruleAgeGroupSchema),
  computed_at: z.string(),
});

export type SummaryRegeneration = z.infer<typeof summaryRegenerationSchema>;
