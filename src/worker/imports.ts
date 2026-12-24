import {
  type ImportBatch,
  type ImportHistoryAnswer,
  type ImportPreflight,
  RISK_CONFIRMATIONS,
  type TypedConfirmations,
} from '@shared/imports';
import { HdcFileError, parseHdcFile } from '@shared/import/parseHdcFile';
import { AGE_OF } from '@shared/vaccine/hdcSourceFields';
import { z } from '@shared/zod';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireAdmin, requireUser } from './access';
import { addressOf, NO_SUCH_ADDRESS, type Scope } from './address';
import { auditEvent } from './auditLog';
import type { AppEnv } from './env';
import {
  describeImport,
  type ImportPlan,
  type ImportRow,
  isConfirmed,
  planImport,
  type StoredIdentity,
  toImportRow,
} from './importPlan';

/** Import (docs/features.md §2, ADR-0020): a Batch is written in one transaction or not at all. */

/** Several times the largest file of the district. */
const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** Rows to a statement. D1 allows 2 MB in the one parameter that holds them. */
const ROWS_PER_STATEMENT = 200;

type RefusalStatus = 400 | 409 | 413 | 429;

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

type Upload = { file: File; fields: Record<string, string> };

/** The file and the text fields of the form, or `null` when there is no file in it. */
async function uploadOf(c: Context<AppEnv>): Promise<Upload | null> {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!form || !(file instanceof File)) return null;
  const fields: Record<string, string> = {};
  for (const [name, value] of form) if (typeof value === 'string') fields[name] = value;
  return { file, fields };
}

/**
 * Stands for a file, the scope it was preflighted for and who did it. The confirmation sends the file
 * again and this with it, so nothing has to be kept between the two requests.
 */
async function fingerprintOf(c: Context<AppEnv>, scope: Scope, file: File) {
  const about = JSON.stringify([scope.fiscal_year, scope.age_group, c.var.user.id, file.name]);
  const bytes = await new Blob([about, '\n', file]).arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const sequenceOf = (c: Context<AppEnv>, { age_group, fiscal_year }: Scope) =>
  c.env.DB.prepare(
    `SELECT coalesce(max(sequence), 0) AS sequence FROM import_batches
     WHERE age_group = ? AND fiscal_year = ?`,
  ).bind(age_group, fiscal_year);

/** Reads the file and compares it with the stored records. Writes nothing. */
async function examine(c: Context<AppEnv>, scope: Scope, file: File) {
  const { rows: parsed } = await parseHdcFile(file, AGE_OF[scope.age_group]);
  const rows = parsed.map(toImportRow);
  const [stored, latest] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT hoscode, pid, cid, sex, birth, check_vhid, is_active FROM epi_records
       WHERE age_group = ? AND fiscal_year = ? AND hoscode IN (SELECT value FROM json_each(?))`,
    ).bind(
      scope.age_group,
      scope.fiscal_year,
      JSON.stringify([...new Set(rows.map((row) => row.hoscode))]),
    ),
    sequenceOf(c, scope),
  ]);
  return {
    rows,
    plan: planImport(scope, rows, stored!.results as StoredIdentity[]),
    /** The number of the latest Batch when the records were read. */
    sequence: (latest!.results[0] as { sequence: number }).sequence,
  };
}

const BATCH_COLUMNS = `batch_id, fiscal_year, age_group, mode, inserted, updated, deactivated, hoscodes,
  imported_at, imported_by`;

type BatchRow = Omit<ImportBatch, 'hoscodes'> & { hoscodes: string };

const fromRow = (row: BatchRow): ImportBatch => ({ ...row, hoscodes: JSON.parse(row.hoscodes) });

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
 * Writes everything about a Batch in one transaction. Throws when any of it fails, and when another
 * Batch has taken `sequence`: the plan was then made on records that have changed since.
 */
async function writeBatch(
  c: Context<AppEnv>,
  batchId: string,
  plan: ImportPlan,
  rows: ImportRow[],
  { fingerprint, sequence }: { fingerprint: string; sequence: number },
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
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO import_batches (${BATCH_COLUMNS}, fingerprint, sequence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      sequence,
    ),
  ];
  for (let from = 0; from < rows.length; from += ROWS_PER_STATEMENT) {
    statements.push(writeRows(c, plan, batchId, rows.slice(from, from + ROWS_PER_STATEMENT)));
  }
  statements.push(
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

const NO_FILE = 'The request must be a form with a file.';

/** The text of an `HdcFileError` is for the administrator and never quotes the file. */
const refuseFile = (c: Context<AppEnv>, error: unknown) => {
  if (!(error instanceof HdcFileError)) throw error;
  return refuse(c, 400, 'INVALID_IMPORT_FILE', error.message);
};

imports.post('/:fiscalYear/:ageGroup/preflight', async (c) => {
  const scope = addressOf(c);
  if (!scope) return invalidRequest(c, NO_SUCH_ADDRESS);
  const upload = await uploadOf(c);
  if (!upload) return invalidRequest(c, NO_FILE);
  try {
    const { plan } = await examine(c, scope, upload.file);
    const fingerprint = await fingerprintOf(c, scope, upload.file);
    return c.json<ImportPreflight>({ ...plan, fingerprint });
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
  if (!upload) return invalidRequest(c, NO_FILE);
  const { file, fields } = upload;

  const fingerprint = await fingerprintOf(c, scope, file);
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
  const before = await answerOfBefore();
  if (before) return before;

  let examined: Awaited<ReturnType<typeof examine>>;
  try {
    examined = await examine(c, scope, file);
  } catch (error) {
    return refuseFile(c, error);
  }
  const { plan, rows } = examined;
  const typed: TypedConfirmations = Object.fromEntries(
    RISK_CONFIRMATIONS.map((name) => [name, fields[name]]),
  );
  if (!isConfirmed(plan, typed)) {
    return refuse(c, 409, 'TYPED_NUMBER_MISMATCH', 'A typed number does not match the Preflight.');
  }

  const sequence = examined.sequence + 1;
  try {
    return c.json(await writeBatch(c, batchId, plan, rows, { fingerprint, sequence }));
  } catch (error) {
    // The same confirmation may have arrived twice, or another Import may have been faster
    const meanwhile = await answerOfBefore();
    if (meanwhile) return meanwhile;
    const latest = await sequenceOf(c, scope).first<{ sequence: number }>();
    if (latest!.sequence < sequence) throw error;
    return refuse(
      c,
      409,
      'CHANGED_MEANWHILE',
      'Another Import changed these records meanwhile. Run the Preflight again.',
    );
  }
});
