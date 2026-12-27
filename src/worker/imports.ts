import {
  type ImportBatch,
  type ImportHistoryAnswer,
  type ImportMode,
  importModeSchema,
  type ImportPreflight,
  type ImportUndo,
  type ImportUndoPreview,
  type ImportUndoRefusal,
  isZipName,
  RISK_CONFIRMATIONS,
  type TypedConfirmations,
} from '@shared/imports';
import { HdcFileError, parseHdcFile, refuseOtherAge } from '@shared/import/parseHdcFile';
import { AGE_OF } from '@shared/vaccine/hdcSourceFields';
import { z } from '@shared/zod';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAdmin, requireUser } from './access';
import { addressOf, NO_SUCH_ADDRESS, type Scope } from './address';
import { auditEvent, type Condition } from './auditLog';
import { openEncryptedZip } from './encryptedZip';
import type { AppEnv } from './env';
import { BATCH_COLUMNS, type BatchRow, fromRow } from './importBatch';
import {
  describeImport,
  type ImportPlan,
  type ImportRow,
  isConfirmed,
  planImport,
  recordsAfter,
  type StoredIdentity,
  toImportRow,
} from './importPlan';
import { judgeBatch, previewUndo, undoBatch } from './importUndo';
import {
  recordsAndRulesOf,
  replaceSummaries,
  selectRecords,
  summarize,
  whileUnchanged,
} from './summaries';
import { scopeOf, storedRules } from './storedRules';

/**
 * Import and Import Undo (docs/features.md §2, ADR-0020): a Batch is written, and undone, in one transaction
 * or not at all.
 */

/** Several times the largest file of the district. */
const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** Rows to a statement. D1 allows 2 MB in the one parameter that holds them. */
const ROWS_PER_STATEMENT = 200;

type RefusalStatus = 400 | 404 | 409 | 413 | 429;

const refuse = (c: Context<AppEnv>, status: RefusalStatus, code: string, message: string) =>
  c.json({ error: { code, message } }, status);

const invalidRequest = (c: Context<AppEnv>, message: string) =>
  refuse(c, 400, 'INVALID_IMPORT_REQUEST', message);

const limitRequests: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { success } = await c.env.IMPORT_LIMIT.limit({ key: c.var.user.id });
  if (!success) {
    return refuse(c, 429, 'TOO_MANY_IMPORT_REQUESTS', 'Too many Import requests. Wait a minute.');
  }
  await next();
};

const limitBody = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => refuse(c, 413, 'IMPORT_FILE_TOO_LARGE', 'The file is larger than 10 MB.'),
});

type Upload = { file: File; mode: ImportMode; fields: Record<string, string> };

/**
 * The file, the mode and the other text fields of the form, or `null` when there is no file in it or the
 * mode does not exist. Without a mode it is the default one, which deactivates nobody.
 */
async function uploadOf(c: Context<AppEnv>): Promise<Upload | null> {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!form || !(file instanceof File)) return null;
  const fields: Record<string, string> = {};
  for (const [name, value] of form) if (typeof value === 'string') fields[name] = value;
  const mode = importModeSchema.default('merge').safeParse(fields.mode);
  return mode.success ? { file, mode: mode.data, fields } : null;
}

/**
 * Stands for a file, the scope and mode it was preflighted for and who did it. The confirmation sends the
 * file again and this with it, so nothing has to be kept between the two requests.
 */
async function fingerprintOf(c: Context<AppEnv>, scope: Scope, { file, mode }: Upload) {
  const about = JSON.stringify([
    scope.fiscal_year,
    scope.age_group,
    mode,
    c.var.user.id,
    file.name,
  ]);
  const bytes = await new Blob([about, '\n', file]).arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * How many Batches and Import Undos have touched these Facilities in the scope. It only ever grows: a Batch
 * is never deleted and is undone at most once. Another number than the Preflight saw makes it a Stale
 * Preflight (`CONTEXT.md` §52).
 */
const progressOf = (scope: Scope, hoscodes: string[]) => ({
  sql: `SELECT count(*) + count(undone_at) AS progress FROM import_batches
    WHERE age_group = ? AND fiscal_year = ? AND EXISTS (
      SELECT 1 FROM json_each(import_batches.hoscodes) AS touched
      WHERE touched.value IN (SELECT value FROM json_each(?)))`,
  params: [scope.age_group, scope.fiscal_year, JSON.stringify(hoscodes)],
});

/** Reads the file and compares it with the stored records. Writes nothing. */
async function examine(c: Context<AppEnv>, scope: Scope, { file, mode }: Upload) {
  const age = AGE_OF[scope.age_group];
  refuseOtherAge(file.name, age); // of a ZIP, whose content has a name of its own
  const { rows: parsed } = await parseHdcFile(
    isZipName(file.name) ? await openEncryptedZip(file, c.env.HDC_ZIP_PASSWORD) : file,
    age,
  );
  const rows = parsed.map(toImportRow);
  const hoscodes = [...new Set(rows.map((row) => row.hoscode))];
  const progress = progressOf(scope, hoscodes);
  const [stored, made] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT hoscode, pid, cid, sex, birth, check_vhid, is_active FROM epi_records
       WHERE age_group = ? AND fiscal_year = ? AND hoscode IN (SELECT value FROM json_each(?))`,
    ).bind(scope.age_group, scope.fiscal_year, JSON.stringify(hoscodes)),
    c.env.DB.prepare(progress.sql).bind(...progress.params),
  ]);
  return {
    rows,
    plan: planImport(scope, mode, rows, stored!.results as StoredIdentity[]),
    /** As it was when the records were read. */
    progress: (made!.results[0] as { progress: number }).progress,
  };
}

/** The Batch that this command reference has written before, if any. */
const writtenAs = (c: Context<AppEnv>, batchId: string) =>
  c.env.DB.prepare(`SELECT ${BATCH_COLUMNS}, fingerprint FROM import_batches WHERE batch_id = ?`)
    .bind(batchId)
    .first<BatchRow & { fingerprint: string }>();

/**
 * Inserts people who are not stored and updates those who are. A column that the file does not have
 * keeps its value, because `json_patch` changes only the keys it is given.
 */
const writeRows = (c: Context<AppEnv>, scope: Scope, batchId: string, rows: ImportRow[]) =>
  c.env.DB.prepare(
    `INSERT INTO epi_records
       (age_group, fiscal_year, hoscode, pid, cid, sex, birth, check_vhid, fields,
        is_active, batch_id, last_seen_batch)
     SELECT ?1, ?2, value ->> 'hoscode', value ->> 'pid', value ->> 'cid', value ->> 'sex',
       value ->> 'birth', value ->> 'check_vhid', value -> 'fields', 1, ?3, ?3
     FROM json_each(?4) WHERE TRUE ORDER BY key
     ON CONFLICT (age_group, fiscal_year, hoscode, pid, (CASE pid WHEN '' THEN cid ELSE '' END),
       sex, birth, check_vhid)
     DO UPDATE SET
       cid = excluded.cid,
       fields = json_patch(fields, excluded.fields),
       is_active = 1,
       deactivated_by_batch = NULL,
       batch_id = excluded.batch_id,
       last_seen_batch = excluded.last_seen_batch`,
  ).bind(scope.age_group, scope.fiscal_year, batchId, JSON.stringify(rows));

/**
 * Deactivates the Active Records of the Batch's Facilities that the Batch has not written, so it has to run
 * after `writeRows`. They are kept, and name the Batch for an Import Undo (ADR-0009).
 */
const deactivateAbsent = (c: Context<AppEnv>, batch: ImportBatch) =>
  c.env.DB.prepare(
    `UPDATE epi_records SET is_active = 0, deactivated_by_batch = ?1
     WHERE age_group = ?2 AND fiscal_year = ?3 AND is_active = 1 AND last_seen_batch <> ?1
       AND hoscode IN (SELECT value FROM json_each(?4))`,
  ).bind(batch.batch_id, batch.age_group, batch.fiscal_year, JSON.stringify(batch.hoscodes));

/**
 * Writes everything about a Batch in one transaction, with the Dashboard Summaries of its scope. Throws when
 * any of it fails, and when `progress` is no longer what it was or `unchanged` does not hold: the plan or the
 * summaries were then made on records that have changed since. The Batch gets no `sequence` in that case,
 * which the table refuses, and that rolls everything back.
 */
async function writeBatch(
  c: Context<AppEnv>,
  batchId: string,
  plan: ImportPlan,
  rows: ImportRow[],
  { fingerprint, progress }: { fingerprint: string; progress: number },
  unchanged: Condition,
): Promise<ImportBatch> {
  const now = new Date();
  const batch: ImportBatch = {
    batch_id: batchId,
    fiscal_year: plan.fiscal_year,
    age_group: plan.age_group,
    mode: plan.mode,
    inserted: plan.new_records,
    updated: plan.matched,
    deactivated: plan.would_deactivate,
    hoscodes: plan.facilities.map(({ hoscode }) => hoscode),
    imported_at: now.toISOString(),
    imported_by: c.var.user.email,
  };
  const stored = await selectRecords(c.env.DB, plan, {
    sql: 'is_active = 1 OR hoscode IN (SELECT value FROM json_each(?))',
    params: [JSON.stringify(batch.hoscodes)],
  });
  const scope = scopeOf(plan.fiscal_year, plan.age_group);
  const summaries = summarize(
    { fiscal_year: plan.fiscal_year, age_group: plan.age_group },
    recordsAfter(plan, rows, stored),
    await storedRules(c.env.DB, scope),
    now,
  );
  const current = progressOf(plan, batch.hoscodes);
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO import_batches (${BATCH_COLUMNS}, fingerprint, sequence)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         CASE WHEN (${current.sql}) = ? AND ${unchanged.sql}
           THEN coalesce(max(sequence), 0) + 1 END
       FROM import_batches WHERE age_group = ? AND fiscal_year = ?`,
    ).bind(
      batch.batch_id,
      batch.fiscal_year,
      batch.age_group,
      batch.mode,
      batch.inserted,
      batch.updated,
      batch.deactivated,
      JSON.stringify(batch.hoscodes),
      batch.imported_at,
      batch.imported_by,
      fingerprint,
      ...current.params,
      progress,
      ...unchanged.params,
      batch.age_group,
      batch.fiscal_year,
    ),
  ];
  for (let from = 0; from < rows.length; from += ROWS_PER_STATEMENT) {
    statements.push(writeRows(c, plan, batchId, rows.slice(from, from + ROWS_PER_STATEMENT)));
  }
  if (batch.mode === 'sync') statements.push(deactivateAbsent(c, batch));
  statements.push(
    ...replaceSummaries(c.env.DB, scope, summaries, now),
    auditEvent(
      c,
      c.var.user,
      'cleanup_epi_data',
      describeImport(batchId, plan),
      now,
      undefined,
      plan,
    ),
  );
  await c.env.DB.batch(statements);
  return batch;
}

export const imports = new Hono<AppEnv>();

imports.use(requireUser, requireAdmin, limitRequests, limitBody);

imports.get('/:fiscalYear/:ageGroup', async (c) => {
  const scope = addressOf(c);
  if (!scope) return invalidRequest(c, NO_SUCH_ADDRESS);
  const { results } = await c.env.DB.prepare(
    `SELECT ${BATCH_COLUMNS} FROM import_batches
     WHERE age_group = ? AND fiscal_year = ? ORDER BY sequence DESC`,
  )
    .bind(scope.age_group, scope.fiscal_year)
    .all<BatchRow>();
  return c.json<ImportHistoryAnswer>({ batches: results.map(fromRow) });
});

const NO_UPLOAD = 'The request must be a form with a file and, if any, a mode that exists.';

/** The text of an `HdcFileError` is for the administrator and never quotes the file. */
const refuseFile = (c: Context<AppEnv>, error: unknown) => {
  if (!(error instanceof HdcFileError)) throw error;
  return refuse(c, 400, 'INVALID_IMPORT_FILE', error.message);
};

imports.post('/:fiscalYear/:ageGroup/preflight', async (c) => {
  const scope = addressOf(c);
  if (!scope) return invalidRequest(c, NO_SUCH_ADDRESS);
  const upload = await uploadOf(c);
  if (!upload) return invalidRequest(c, NO_UPLOAD);
  try {
    const { plan, progress } = await examine(c, scope, upload);
    const fingerprint = await fingerprintOf(c, scope, upload);
    return c.json<ImportPreflight>({ ...plan, fingerprint, progress });
  } catch (error) {
    return refuseFile(c, error);
  }
});

/** `batchId` is the command reference that the browser made up: the same one never writes twice. */
imports.put('/:fiscalYear/:ageGroup/:batchId', async (c) => {
  const scope = addressOf(c);
  if (!scope) return invalidRequest(c, NO_SUCH_ADDRESS);
  const reference = z.uuid().safeParse(c.req.param('batchId'));
  if (!reference.success) return invalidRequest(c, 'The command reference must be a UUID.');
  const batchId = reference.data;
  const upload = await uploadOf(c);
  if (!upload) return invalidRequest(c, NO_UPLOAD);
  const { fields } = upload;

  const fingerprint = await fingerprintOf(c, scope, upload);
  if (fields.fingerprint !== fingerprint) {
    return refuse(c, 409, 'DIFFERENT_FILE', 'This is not the file that was preflighted.');
  }
  /** The answer to a reference that has been used, or `null` when it has not. */
  const answerOfBefore = async () => {
    const before = await writtenAs(c, batchId);
    if (!before) return null;
    const { fingerprint: original, ...batch } = before;
    return original === fingerprint
      ? c.json<ImportBatch>(fromRow(batch))
      : refuse(c, 409, 'REFERENCE_USED', 'Another Import has used this command reference.');
  };
  const refuseAsStale = () =>
    refuse(
      c,
      409,
      'STALE_PREFLIGHT',
      'An Import or Import Undo changed these Facilities since the Preflight. Run it again.',
    );
  const before = await answerOfBefore();
  if (before) return before;

  let examined: Awaited<ReturnType<typeof examine>>;
  try {
    examined = await examine(c, scope, upload);
  } catch (error) {
    return refuseFile(c, error);
  }
  const { plan, rows, progress } = examined;
  // The same confirmation may have arrived twice, and the other one is what changed the records
  if (fields.progress !== String(progress)) return (await answerOfBefore()) ?? refuseAsStale();
  const typed: TypedConfirmations = Object.fromEntries(
    RISK_CONFIRMATIONS.map((name) => [name, fields[name]]),
  );
  if (!isConfirmed(plan, typed)) {
    return refuse(c, 409, 'TYPED_NUMBER_MISMATCH', 'A typed number does not match the Preflight.');
  }

  try {
    const batch = await whileUnchanged(
      c.env.DB,
      recordsAndRulesOf(scopeOf(plan.fiscal_year, plan.age_group)),
      (unchanged) => writeBatch(c, batchId, plan, rows, { fingerprint, progress }, unchanged),
    );
    return c.json<ImportBatch>(batch);
  } catch (error) {
    const meanwhile = await answerOfBefore();
    if (meanwhile) return meanwhile;
    const { sql, params } = progressOf(
      scope,
      plan.facilities.map(({ hoscode }) => hoscode),
    );
    const latest = await c.env.DB.prepare(sql)
      .bind(...params)
      .first<number>('progress');
    if (latest === progress) throw error;
    return refuseAsStale();
  }
});

imports.get('/:fiscalYear/:ageGroup/undo', async (c) => {
  const scope = addressOf(c);
  if (!scope) return invalidRequest(c, NO_SUCH_ADDRESS);
  return c.json<ImportUndoPreview>(await previewUndo(c, scope));
});

const UNDO_REFUSAL_MESSAGE: Record<ImportUndoRefusal, string> = {
  NO_BATCH: 'There is no such Batch in this Fiscal Year and Age Group.',
  ALREADY_UNDONE: 'This Batch has been undone.',
  NEWER_IMPORT: 'This is not the latest Batch.',
  UPDATED_EXISTING: 'This Batch updated stored records. Import the correct file again.',
  RECORDS_DIFFER: 'The records are not what this Batch left behind. Import the correct file again.',
};

/** Needs no command reference: a Batch can be undone once, so the request sent again changes nothing. */
imports.post('/:fiscalYear/:ageGroup/:batchId/undo', async (c) => {
  const scope = addressOf(c);
  if (!scope) return invalidRequest(c, NO_SUCH_ADDRESS);
  const refuseUndo = (code: ImportUndoRefusal) =>
    refuse(c, code === 'NO_BATCH' ? 404 : 409, code, UNDO_REFUSAL_MESSAGE[code]);

  const batchId = c.req.param('batchId');
  const found = await judgeBatch(c, scope, batchId);
  if (!found) return refuseUndo('NO_BATCH');
  if (found.refusal) return refuseUndo(found.refusal);
  try {
    const undo = await whileUnchanged(
      c.env.DB,
      recordsAndRulesOf(scopeOf(scope.fiscal_year, scope.age_group)),
      (unchanged) => undoBatch(c, found.batch, unchanged),
    );
    return c.json<ImportUndo>(undo);
  } catch (error) {
    const meanwhile = await judgeBatch(c, scope, batchId);
    if (!meanwhile?.refusal) throw error;
    return refuseUndo(meanwhile.refusal);
  }
});
