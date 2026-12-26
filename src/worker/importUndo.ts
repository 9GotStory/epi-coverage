import type {
  ImportBatch,
  ImportUndo,
  ImportUndoPreview,
  ImportUndoRefusal,
} from '@shared/imports';
import type { Context } from 'hono';
import type { Scope } from './address';
import { auditEvent, type Condition } from './auditLog';
import type { AppEnv } from './env';
import { BATCH_COLUMNS, type BatchRow, fromRow } from './importBatch';
import { replaceSummaries, selectRecords, summarize } from './summaries';
import { scopeOf, storedRules } from './storedRules';

/** Import Undo (`CONTEXT.md` §47): exact or refused (ADR-0009), and in one transaction (ADR-0020). */

const recordsOfBatch = (condition: string) => `(SELECT count(*) FROM epi_records AS record
  WHERE record.age_group = import_batches.age_group AND record.fiscal_year = import_batches.fiscal_year
    AND ${condition} = import_batches.batch_id)`;

/**
 * An `ImportUndoRefusal` for a row of `import_batches`, or NULL when it can be undone exactly. The preview
 * and the write transaction both ask this, so neither can allow what the other refuses. The last condition
 * is what makes the numbers of the preview hold: they are always those of the Batch itself.
 */
const REFUSAL = `CASE
  WHEN undone_at IS NOT NULL THEN 'ALREADY_UNDONE'
  WHEN EXISTS (SELECT 1 FROM import_batches AS later
    WHERE later.age_group = import_batches.age_group AND later.fiscal_year = import_batches.fiscal_year
      AND later.sequence > import_batches.sequence) THEN 'NEWER_IMPORT'
  WHEN updated > 0 THEN 'UPDATED_EXISTING'
  WHEN ${recordsOfBatch('record.is_active = 1 AND record.last_seen_batch')} <> inserted
    OR ${recordsOfBatch('record.deactivated_by_batch')} <> deactivated THEN 'RECORDS_DIFFER'
  END`;

type JudgedRow = BatchRow & { refusal: ImportUndoRefusal | null };

const judged = ({ refusal, ...row }: JudgedRow) => ({ refusal, batch: fromRow(row) });

/** The Batch with this id in the scope and why it cannot be undone, or `null` when there is no such Batch. */
export async function judgeBatch(c: Context<AppEnv>, scope: Scope, batchId: string) {
  const row = await c.env.DB.prepare(
    `SELECT ${BATCH_COLUMNS}, ${REFUSAL} AS refusal FROM import_batches
     WHERE batch_id = ? AND age_group = ? AND fiscal_year = ?`,
  )
    .bind(batchId, scope.age_group, scope.fiscal_year)
    .first<JudgedRow>();
  return row && judged(row);
}

type FacilityRow = {
  hoscode: string;
  would_deactivate: number;
  would_reactivate: number;
  active: number;
};

/** What undoing the latest Batch of the scope would change. Writes nothing. */
export async function previewUndo(c: Context<AppEnv>, scope: Scope): Promise<ImportUndoPreview> {
  const { fiscal_year, age_group } = scope;
  const [latest, perFacility] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT ${BATCH_COLUMNS}, ${REFUSAL} AS refusal FROM import_batches
       WHERE age_group = ? AND fiscal_year = ? ORDER BY sequence DESC LIMIT 1`,
    ).bind(age_group, fiscal_year),
    c.env.DB.prepare(
      `SELECT hoscode,
         count(*) FILTER (WHERE is_active = 1 AND last_seen_batch = latest_id) AS would_deactivate,
         count(*) FILTER (WHERE deactivated_by_batch = latest_id) AS would_reactivate,
         count(*) FILTER (WHERE is_active = 1) AS active
       FROM epi_records, (SELECT batch_id AS latest_id FROM import_batches
         WHERE age_group = ?1 AND fiscal_year = ?2 ORDER BY sequence DESC LIMIT 1)
       WHERE age_group = ?1 AND fiscal_year = ?2 GROUP BY hoscode ORDER BY hoscode`,
    ).bind(age_group, fiscal_year),
  ]);
  const row = (latest!.results as JudgedRow[])[0];
  if (!row) return { eligible: false, fiscal_year, age_group, batch: null, refusal: 'NO_BATCH' };
  const { batch, refusal } = judged(row);
  if (refusal) return { eligible: false, fiscal_year, age_group, batch, refusal };

  const facilities = perFacility!.results as FacilityRow[];
  const active = facilities.reduce((sum, facility) => sum + facility.active, 0);
  return {
    eligible: true,
    fiscal_year,
    age_group,
    batch,
    would_deactivate: batch.inserted,
    would_reactivate: batch.deactivated,
    active_after: active - batch.inserted + batch.deactivated,
    facilities: facilities
      .filter((facility) => facility.would_deactivate + facility.would_reactivate > 0)
      .map(({ hoscode, would_deactivate, would_reactivate }) => ({
        hoscode,
        would_deactivate,
        would_reactivate,
      })),
  };
}

/**
 * Undoes the Batch in one transaction, with the Dashboard Summaries of its scope. Throws when any of it
 * fails, and when the Batch can no longer be undone or `unchanged` does not hold: the Batch then loses its
 * `sequence`, which the table refuses, and that rolls everything back.
 */
export async function undoBatch(
  c: Context<AppEnv>,
  batch: ImportBatch,
  unchanged: Condition,
): Promise<ImportUndo> {
  const now = new Date();
  const { batch_id, age_group, fiscal_year } = batch;
  const undo: ImportUndo = {
    fiscal_year,
    age_group,
    batch_id,
    deactivated: batch.inserted,
    reactivated: batch.deactivated,
    undone_at: now.toISOString(),
  };
  // The Active Records as the two updates below leave them
  const left = await selectRecords(c.env.DB, batch, {
    sql: '(is_active = 1 AND last_seen_batch <> ?) OR deactivated_by_batch = ?',
    params: [batch_id, batch_id],
  });
  const scope = scopeOf(fiscal_year, age_group);
  const rules = await storedRules(c.env.DB, scope);
  const summaries = summarize({ fiscal_year, age_group }, left, rules, now);
  await c.env.DB.batch([
    // First, because it judges the records as they are before the undo
    c.env.DB.prepare(
      `UPDATE import_batches
       SET undone_at = ?, sequence = CASE WHEN (${REFUSAL}) IS NULL AND ${unchanged.sql}
         THEN sequence END
       WHERE batch_id = ?`,
    ).bind(undo.undone_at, ...unchanged.params, batch_id),
    c.env.DB.prepare(
      `UPDATE epi_records SET is_active = 0
       WHERE age_group = ? AND fiscal_year = ? AND is_active = 1 AND last_seen_batch = ?`,
    ).bind(age_group, fiscal_year, batch_id),
    c.env.DB.prepare(
      `UPDATE epi_records SET is_active = 1, deactivated_by_batch = NULL
       WHERE age_group = ? AND fiscal_year = ? AND deactivated_by_batch = ?`,
    ).bind(age_group, fiscal_year, batch_id),
    ...replaceSummaries(c.env.DB, scope, summaries, now),
    auditEvent(
      c,
      c.var.user,
      'undo_epi_import',
      `Batch ${batch_id}: undone (${batch.mode}). ${age_group} FY ${fiscal_year}: ` +
        `${undo.deactivated} deactivated, ${undo.reactivated} reactivated; ` +
        `facilities [${batch.hoscodes.join(', ')}]`,
      now,
    ),
  ]);
  return undo;
}
