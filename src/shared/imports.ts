import { fiscalYearSchema, ruleAgeGroupSchema } from './vaccineRules';
import { z } from './zod';

/** Import (`CONTEXT.md` §27) over HTTP (docs/spec.md §3.1). No answer holds individual-level data. */

/** An encrypted ZIP from HDC Data Exchange. Only the Worker can open it (Issue #250). */
export const isZipName = (name: string) => /\.zip$/i.test(name);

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

/** Why a Batch cannot be undone (`CONTEXT.md` §47, ADR-0009). Also the error code of the refused request. */
export const importUndoRefusalSchema = z.enum([
  /** There is no such Batch. */
  'NO_BATCH',
  'ALREADY_UNDONE',
  /** It is not the latest Batch of its scope, undone or not. */
  'NEWER_IMPORT',
  /** It wrote over stored values, which nobody kept. */
  'UPDATED_EXISTING',
  /** The stored records are not what the Batch says it left behind. */
  'RECORDS_DIFFER',
]);
export type ImportUndoRefusal = z.infer<typeof importUndoRefusalSchema>;

const undoScope = { fiscal_year: fiscalYearSchema, age_group: ruleAgeGroupSchema };

const undoChanges = {
  /** Active Records that the Batch added. */
  would_deactivate: count,
  /** Records that the Batch deactivated. */
  would_reactivate: count,
};

/**
 * `GET /api/imports/:fiscalYear/:ageGroup/undo`: what an Import Undo of the latest Batch would change.
 * Nothing else changes these numbers without a newer Batch, so confirming it needs no more than the Batch.
 */
export const importUndoPreviewSchema = z.discriminatedUnion('eligible', [
  z.object({
    eligible: z.literal(true),
    ...undoScope,
    batch: importBatchSchema,
    ...undoChanges,
    /** Active Records of the whole scope afterwards. */
    active_after: count,
    /** Only those with a change. */
    facilities: z.array(z.object({ hoscode: z.string(), ...undoChanges })),
  }),
  z.object({
    eligible: z.literal(false),
    ...undoScope,
    batch: importBatchSchema.nullable(),
    refusal: importUndoRefusalSchema,
  }),
]);

export type ImportUndoPreview = z.infer<typeof importUndoPreviewSchema>;

/** `POST /api/imports/:fiscalYear/:ageGroup/:batchId/undo`: what the Import Undo changed. */
export const importUndoSchema = z.object({
  ...undoScope,
  batch_id: z.string(),
  deactivated: count,
  reactivated: count,
  undone_at: z.string(),
});

export type ImportUndo = z.infer<typeof importUndoSchema>;
