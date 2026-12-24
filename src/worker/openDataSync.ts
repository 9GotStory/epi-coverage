import { type OpenDataTable, openDataTableSchema } from '@shared/openData';
import { systemEvent } from './auditLog';
import { selectableFiscalYears } from './fiscalYears';

/**
 * Copies aggregate HDC OpenData from MOPH into `opendata_cache` (ADR-0004): one request at a time, paced, with
 * few retries. What could not be fetched keeps the rows it had.
 */

const ENDPOINT = 'https://opendata.moph.go.th/api/report_data';
const USER_AGENT = 'EPI-Coverage (district childhood immunization coverage; OpenData sync)';
/** Phrae. */
const PROVINCE = '54';
/** Song district. */
const AREACODE_PREFIX = '5406';
const MAX_RECORDS = 10_000;

/** Between two datasets, whatever became of the first. */
const PACING_MS = 2000;
/** After the first and the second transient failure; the third is final. */
const BACKOFF_MS = [5000, 10_000];
const REQUEST_TIMEOUT_MS = 30_000;

/** Cloudflare ends a scheduled run after 15 minutes, and a run that is cut off records nothing. */
const MAX_RUN_MS = 15 * 60 * 1000;
/** From then on no dataset is started. The slowest one takes less than the time that is left. */
const LAST_START_MS = 12 * 60 * 1000;

/** Rows to a statement. D1 allows 2 MB in the one parameter that holds them. */
const ROWS_PER_STATEMENT = 200;

/** Goes into the Audit Log, so it never quotes what MOPH answered. */
type Failure = { category: string; diagnostic: string };
type Outcome = { records: object[] } | Failure;

const inDistrict = (record: unknown): record is object =>
  typeof record === 'object' &&
  record !== null &&
  'areacode' in record &&
  String(record.areacode).startsWith(AREACODE_PREFIX);

async function outcomeOf(response: Response): Promise<Outcome> {
  const contentType = response.headers.get('Content-Type') ?? 'unknown';
  const diagnostic =
    `opendata_upstream status=${response.status} content-type=${contentType}`.slice(0, 200);
  if (!response.ok) {
    await response.body?.cancel();
    return { category: 'http_error', diagnostic };
  }
  const text = await response.text();
  let body: { error?: unknown; statusCode?: unknown; data?: unknown } | null;
  try {
    body = JSON.parse(text);
  } catch {
    return { category: /^\s*[{[]/.test(text) ? 'malformed_json' : 'non_json', diagnostic };
  }
  // MOPH can also say in the body of a success that it failed
  if (body?.error != null || Number(body?.statusCode) >= 400) {
    return { category: 'json_error', diagnostic };
  }
  if (!Array.isArray(body?.data)) return { category: 'invalid_contract', diagnostic };
  return { records: body.data.filter(inDistrict) };
}

const isTransient = (status: number) => status === 429 || status >= 500;

async function fetchDataset(table: OpenDataTable, fiscalYear: number): Promise<Outcome> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({
          tableName: table,
          year: String(fiscalYear),
          province: PROVINCE,
          type: 'json',
          limit: MAX_RECORDS,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const outcome = await outcomeOf(response);
      const backoff = BACKOFF_MS[attempt];
      if (!isTransient(response.status) || backoff === undefined) return outcome;
      await scheduler.wait(backoff);
    } catch {
      // No answer, or one that was cut short. ADR-0004 does not retry it
      return { category: 'http_error', diagnostic: 'request_failed' };
    }
  }
}

/** The statements that put these records in place of the ones the dataset has for the Fiscal Year. */
function replaceDataset(
  db: D1Database,
  { table, fiscalYear, records }: { table: OpenDataTable; fiscalYear: number; records: object[] },
  syncId: string,
  at: Date,
) {
  const statements = [
    db
      .prepare('DELETE FROM opendata_cache WHERE table_name = ? AND fiscal_year = ?')
      .bind(table, fiscalYear),
  ];
  for (let from = 0; from < records.length; from += ROWS_PER_STATEMENT) {
    const rows = records.slice(from, from + ROWS_PER_STATEMENT);
    statements.push(
      db
        .prepare(
          `INSERT INTO opendata_cache
             (table_name, fiscal_year, hospcode, areacode, raw_json, sync_id, updated_at)
           SELECT ?, ?, coalesce(value ->> 'hospcode', ''), value ->> 'areacode', value, ?, ?
           FROM json_each(?) ORDER BY key`,
        )
        .bind(table, fiscalYear, syncId, at.toISOString(), JSON.stringify(rows)),
    );
  }
  return statements;
}

/** Whether no other sync is running; then this one is, until it is over or its time is up. */
async function takeTurn(db: D1Database, syncId: string, now: number) {
  const taken = await db
    .prepare(
      `INSERT INTO opendata_sync (id, sync_id, expires_at) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET sync_id = excluded.sync_id, expires_at = excluded.expires_at
         WHERE expires_at <= ?
       RETURNING sync_id`,
    )
    .bind(syncId, new Date(now + MAX_RUN_MS).toISOString(), new Date(now).toISOString())
    .first();
  return taken !== null;
}

async function syncAll(db: D1Database, syncId: string, startedAt: number) {
  const fetched: { table: OpenDataTable; fiscalYear: number; records: object[] }[] = [];
  const failed: ({ pair: string } & Failure)[] = [];
  // Newest year first, so that a run out of time has the years that still change
  const pairs = (await selectableFiscalYears(db)).flatMap((fiscalYear) =>
    openDataTableSchema.options.map((table) => ({ table, fiscalYear })),
  );
  for (const [index, { table, fiscalYear }] of pairs.entries()) {
    const pair = `${table}:${fiscalYear}`;
    if (Date.now() - startedAt >= LAST_START_MS) {
      failed.push({ pair, category: 'not_attempted', diagnostic: 'out_of_time' });
      continue;
    }
    const outcome = await fetchDataset(table, fiscalYear);
    if ('records' in outcome) fetched.push({ table, fiscalYear, records: outcome.records });
    else failed.push({ pair, ...outcome });
    if (index < pairs.length - 1) await scheduler.wait(PACING_MS);
  }

  const event = (status: string, at: Date) =>
    systemEvent(
      db,
      syncId,
      'sync_opendata',
      JSON.stringify({
        status,
        success: fetched.length,
        failed: failed.length,
        fresh: fetched.reduce((sum, { records }) => sum + records.length, 0),
        failed_details: failed,
        source: 'trigger',
      }),
      at,
    );
  if (failed.length > 0) console.error('OpenData sync: not everything was fetched', failed);
  const status =
    failed.length === 0 ? 'success' : fetched.length === 0 ? 'upstream_failure' : 'partial_success';
  const at = new Date();
  try {
    await db.batch([
      ...fetched.flatMap((dataset) => replaceDataset(db, dataset, syncId, at)),
      event(status, at),
    ]);
  } catch (error) {
    // Only an answer may have been lost: then the first event is there, and this one is not written
    await event('commit_failure', at).run();
    throw error;
  }
}

/** Runs one sync, unless another is running. */
export async function syncOpenData({ DB: db }: Cloudflare.Env) {
  const syncId = crypto.randomUUID();
  const startedAt = Date.now();
  if (!(await takeTurn(db, syncId, startedAt))) {
    console.warn('OpenData sync: another one is running');
    return;
  }
  try {
    await syncAll(db, syncId, startedAt);
  } finally {
    await db.prepare('DELETE FROM opendata_sync WHERE sync_id = ?').bind(syncId).run();
  }
}
