import { unlessEmpty, z } from './zod.ts';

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

/**
 * `POST /api/vaccine-rules/suggestions`: the rules of one Age Group, stored or not, as far as a
 * suggestion depends on them. A column may be unfinished, because the rule form asks while staff type.
 */
export const suggestRulesSchema = z.object({
  rules: z.array(
    z.object({
      rule_id: z.string(),
      required_fields: z.array(z.string()),
      branch_alt_fields: z.array(z.string()).default([]),
    }),
  ),
});

/** As the browser sends it. */
export type SuggestRules = z.input<typeof suggestRulesSchema>;

const ruleSuggestionSchema = z.object({
  rule_id: z.string(),
  /** `null` when no column of the rule has a default Target Age. */
  target_age_months: z.int().min(0).nullable(),
  date_checks: dateChecksSchema,
});

export type RuleSuggestion = z.infer<typeof ruleSuggestionSchema>;

/** One suggestion for each rule of the request, in the same order. */
export const ruleSuggestionsAnswerSchema = z.object({ suggestions: z.array(ruleSuggestionSchema) });

export type RuleSuggestionsAnswer = z.infer<typeof ruleSuggestionsAnswerSchema>;

const notBlank = z.string().regex(/\S/);

/** A dose column of an import file (docs/schema.md §9). */
export const COLUMN_NAME = /^[a-z][a-z0-9_]*_date$/;

const columnSchema = z.string().regex(COLUMN_NAME);

/** A Vaccine Rule as `PUT /api/vaccine-rules/:fiscalYear/:ageGroup` receives it; the address says its scope. */
const ruleEntrySchema = z
  .object({
    rule_id: notBlank,
    view_type: vaccineRuleSchema.shape.view_type,
    vaccine_group: notBlank,
    display_name: notBlank,
    hdc_code: z.string().default(''),
    required_fields: z.array(columnSchema).min(1),
    logic_type: vaccineRuleSchema.shape.logic_type,
    branch_alt_fields: z.array(columnSchema).default([]),
    is_required_for_v2: z.boolean().default(true),
    is_active: z.boolean().default(true),
    /** Not sent, or empty: the rule has none. */
    target_age_months: unlessEmpty(z.int().min(0)),
    note: z.string().default(''),
    /** The next four keep the stored value when they are not sent. */
    metric_key: unlessEmpty(z.string()),
    date_checks: dateChecksSchema.optional(),
    /** Empty: no limit on that side of the Birth Window. */
    born_on_or_after: z.string().nullish(),
    born_before: z.string().nullish(),
  })
  .refine((rule) => rule.logic_type !== 'BRANCH' || rule.branch_alt_fields.length > 0, {
    path: ['branch_alt_fields'],
  });

/**
 * `PUT /api/vaccine-rules/:fiscalYear/:ageGroup`: the whole set of rules as it will be. A stored rule
 * that is to go must be named, so that no rule disappears silently.
 */
export const saveRulesSchema = z.object({
  rules: z.array(ruleEntrySchema),
  deleted_rule_ids: z.array(notBlank).default([]),
});

export type SaveRules = z.infer<typeof saveRulesSchema>;
