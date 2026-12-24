import { fiscalYearSchema, ruleAgeGroupSchema } from './vaccineRules';
import { z } from './zod';

/** Import (`CONTEXT.md` §27) over HTTP (docs/spec.md §3.1). No answer holds individual-level data. */

const count = z.number().int().nonnegative();

/** `merge` is the default mode; `sync` is the Full-File Sync (`CONTEXT.md` §29). */
export const importModeSchema = z.enum(['merge', 'sync']);
export type ImportMode = z.infer<typeof importModeSchema>;

const scope = {
  fiscal_year: fiscalYearSchema,
  age_group: ruleAgeGroupSchema,
  mode: importModeSchema,
};

const changes = {
  active_before: count,
  /** Records in the file that are stored already, Active or not. */
  matched: count,
  new_records: count,
  /** Always 0 in the default mode. */
  would_deactivate: count,
  outside_cohort: count,
};

/** The numbers an administrator types, one for each risk that the Preflight found (Issue #136). */
export const RISK_CONFIRMATIONS = ['existing_children', 'outside_cohort'] as const;
export type RiskConfirmation = (typeof RISK_CONFIRMATIONS)[number];
export type TypedConfirmations = Partial<Record<RiskConfirmation, string>>;

/** `POST /api/imports/:fiscalYear/:ageGroup/preflight`: how the file would change the Active Records. */
export const importPreflightSchema = z.object({
  ...scope,
  ...changes,
  /** Stands for this file, this scope and mode, and this administrator. The confirmation has to bring it back. */
  fingerprint: z.string(),
  /**
   * How many Batches and Import Undos had touched these Facilities in this scope. The confirmation has to
   * bring it back: another number by then means a Stale Preflight (`CONTEXT.md` §52).
   */
  progress: count,
  facilities: z.array(z.object({ hoscode: z.string(), ...changes })),
  risk: z.object({
    /** Facilities with Active Records of which the file has none. */
    zero_match_hoscodes: z.array(z.string()),
    shrink_over_threshold: z.boolean(),
    outside_cohort_birth_range: z.boolean(),
  }),
  shrink_threshold: z.number(),
  /** `yyyy-MM-dd`, both inclusive (`CONTEXT.md` §46). */
  cohort_birth_range: z.object({ start: z.string(), end: z.string() }),
  /** The one Fiscal Year that every birth outside the range belongs to; `null` when none or several. */
  outside_cohort_fiscal_year: fiscalYearSchema.nullable(),
  /** `null`: nothing has to be typed. */
  required_confirmations: z
    .object({ existing_children: count.optional(), outside_cohort: count.optional() })
    .nullable(),
});

export type ImportPreflight = z.infer<typeof importPreflightSchema>;

/**
 * A Batch (`CONTEXT.md` §28). `PUT /api/imports/:fiscalYear/:ageGroup/:batchId` answers the one that the
 * confirmation wrote, now or the first time it was sent.
 */
export const importBatchSchema = z.object({
  ...scope,
  batch_id: z.string(),
  inserted: count,
  updated: count,
  deactivated: count,
  hoscodes: z.array(z.string()),
  imported_at: z.string(),
  /** The email address of the administrator. */
  imported_by: z.string(),
});

export type ImportBatch = z.infer<typeof importBatchSchema>;

/** `GET /api/imports/:fiscalYear/:ageGroup`, newest first. */
export const importHistoryAnswerSchema = z.object({ batches: z.array(importBatchSchema) });

export type ImportHistoryAnswer = z.infer<typeof importHistoryAnswerSchema>;
