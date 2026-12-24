import { z } from './zod';

/** In the Buddhist Era. */
export const fiscalYearSchema = z.int().min(2500).max(2999);

/** The Age Groups that have Vaccine Rules, as rules name them. */
export const ruleAgeGroupSchema = z.enum(['1yr', '2yr', '3yr', '5yr']);

export type RuleAgeGroup = z.infer<typeof ruleAgeGroupSchema>;

const datePairSchema = z.object({ field: z.string(), other_field: z.string() });

/** Vaccine Date Checks (`CONTEXT.md` §23). */
const dateChecksSchema = z.object({
  before_birth: z.boolean(),
  allow_on_birth: z.boolean(),
  same_day_pairs: z.array(datePairSchema),
  ordered_pairs: z.array(datePairSchema),
});

/** A Vaccine Rule (`CONTEXT.md` §19) as `docs/schema.md` §9 describes it. */
export const vaccineRuleSchema = z.object({
  rule_id: z.string(),
  fiscal_year: fiscalYearSchema,
  age_group: ruleAgeGroupSchema,
  view_type: z.union([z.literal(1), z.literal(2)]),
  vaccine_group: z.string(),
  display_name: z.string(),
  hdc_code: z.string(),
  required_fields: z.array(z.string()),
  logic_type: z.enum(['ALL', 'ANY', 'BRANCH']),
  branch_alt_fields: z.array(z.string()),
  is_required_for_v2: z.boolean(),
  is_active: z.boolean(),
  /** Absent when nobody set one. */
  target_age_months: z.int().min(0).optional(),
  note: z.string(),
  /** Identifies the same metric in every Fiscal Year (docs/specs/comparison-page-improvement.md, Decision E). */
  metric_key: z.string().min(1),
  /** Absent when nobody set any; the engine then derives them from the rules of the Age Group. */
  date_checks: dateChecksSchema.optional(),
  /** The Birth Window: `yyyy-MM-dd`, or `''` for no limit. */
  born_on_or_after: z.string(),
  born_before: z.string(),
});

export type StoredVaccineRule = z.infer<typeof vaccineRuleSchema>;

/** `GET /api/vaccine-rules/:fiscalYear/:ageGroup`, in the order staff see them. */
export const vaccineRulesAnswerSchema = z.object({ rules: z.array(vaccineRuleSchema) });

export type VaccineRulesAnswer = z.infer<typeof vaccineRulesAnswerSchema>;

/** `POST /api/vaccine-rules/:fiscalYear/defaults`: writes the default rules. */
export const seedRulesSchema = z.object({
  /** Whether to delete the rules the Fiscal Year has. Otherwise a year that has any is refused. */
  replace: z.boolean(),
});

export type SeedRules = z.infer<typeof seedRulesSchema>;

/** `POST /api/vaccine-rules/:fiscalYear/clone`: copies the rules of another Fiscal Year into this one. */
export const cloneRulesSchema = z.object({ from: fiscalYearSchema });

export type CloneRules = z.infer<typeof cloneRulesSchema>;
