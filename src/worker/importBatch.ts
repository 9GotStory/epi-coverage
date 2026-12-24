import type { ImportBatch } from '@shared/imports';

/** How a Batch (`CONTEXT.md` §28) is read from `import_batches`. */

export const BATCH_COLUMNS = `batch_id, fiscal_year, age_group, mode, inserted, updated, deactivated, hoscodes,
  imported_at, imported_by`;

export type BatchRow = Omit<ImportBatch, 'hoscodes'> & { hoscodes: string };

export const fromRow = (row: BatchRow): ImportBatch => ({
  ...row,
  hoscodes: JSON.parse(row.hoscodes),
});
