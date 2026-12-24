import {
  type OpenDataSyncOutcome,
  type OpenDataTable,
  openDataTableSchema,
} from '@shared/openData';
import { DurableObject, exports } from 'cloudflare:workers';
import { type Actor, backgroundEvent, type Condition, SYSTEM } from './auditLog';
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

/** Cloudflare ends a run after 15 minutes, of a schedule or an alarm. One that is cut off records nothing. */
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

/** For the object to begin with a sync that was handed to it. If it does not, others need not wait longer. */
export const HAND_OVER_MS = 60 * 1000;

const isoIn = (ms: number, now: number) => new Date(now + ms).toISOString();

/**
 * The statement that makes this the sync that is running, until it is over or `lastsMs` have passed. It writes
 * no row while another one is running, or unless `onlyIf` holds.
 */
export const takeTurn = (
  db: D1Database,
  syncId: string,
  now: number,
  lastsMs: number,
  onlyIf: Condition = { sql: 'TRUE', params: [] },
) =>
  db
    .prepare(
      `INSERT INTO opendata_sync (id, sync_id, expires_at) SELECT 1, ?, ? WHERE ${onlyIf.sql}
       ON CONFLICT (id) DO UPDATE SET sync_id = excluded.sync_id, expires_at = excluded.expires_at
         WHERE expires_at <= ?`,
    )
    .bind(syncId, isoIn(lastsMs, now), ...onlyIf.params, isoIn(0, now));

/** Lets the next sync run. Does nothing when this one is not the one that is running. */
const endTurn = (db: D1Database, syncId: string) =>
  db.prepare('DELETE FROM opendata_sync WHERE sync_id = ?').bind(syncId).run();

/** One sync, and who started it. */
type Sync = { id: string; source: OpenDataSyncOutcome['source']; actor: Actor };

async function syncAll(db: D1Database, sync: Sync, startedAt: number) {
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

  const event = (status: OpenDataSyncOutcome['status'], at: Date) => {
    const outcome: OpenDataSyncOutcome = {
      status,
      success: fetched.length,
      failed: failed.length,
      fresh: fetched.reduce((sum, { records }) => sum + records.length, 0),
      source: sync.source,
    };
    const details = JSON.stringify({ ...outcome, failed_details: failed });
    return backgroundEvent(db, sync.actor, sync.id, 'sync_opendata', details, at);
  };
  if (failed.length > 0) console.error('OpenData sync: not everything was fetched', failed);
  const status =
    failed.length === 0 ? 'success' : fetched.length === 0 ? 'upstream_failure' : 'partial_success';
  const at = new Date();
  try {
    await db.batch([
      ...fetched.flatMap((dataset) => replaceDataset(db, dataset, sync.id, at)),
      event(status, at),
    ]);
  } catch (error) {
    // Only an answer may have been lost: then the first event is there, and this one is not written
    await event('commit_failure', at).run();
    throw error;
  }
}

/** Runs the sync whose turn it is. */
async function runTurn(db: D1Database, sync: Sync, startedAt: number) {
  try {
    await syncAll(db, sync, startedAt);
  } finally {
    await endTurn(db, sync.id);
  }
}

/** The daily sync. Does nothing while another one is running. */
export async function syncOnSchedule({ DB: db }: Cloudflare.Env) {
  const sync: Sync = { id: crypto.randomUUID(), source: 'trigger', actor: SYSTEM };
  const startedAt = Date.now();
  if ((await takeTurn(db, sync.id, startedAt, MAX_RUN_MS).run()).meta.changes === 0) {
    console.warn('OpenData sync: another one is running');
    return;
  }
  await runTurn(db, sync, startedAt);
}

/**
 * Runs the sync that a superadmin started. It takes minutes, and Cloudflare stops the work of a request soon
 * after the browser has gone, so an alarm does it. There is one object, because one sync runs at a time.
 */
export class ManualOpenDataSync extends DurableObject {
  /** `sync` has its turn already, for `HAND_OVER_MS`. */
  async start(sync: Omit<Sync, 'source'>) {
    this.ctx.storage.kv.put('sync', { ...sync, source: 'manual' } satisfies Sync);
    await this.ctx.storage.setAlarm(Date.now());
  }

  /**
   * Cloudflare runs an alarm that failed or was cut off again. By then the sync may have lost its turn, or be
   * over but for its turn.
   */
  override async alarm() {
    const sync = this.ctx.storage.kv.get<Sync>('sync');
    if (!sync) return;
    const { DB: db } = this.env;
    const startedAt = Date.now();
    const kept = await db
      .prepare(
        `UPDATE opendata_sync SET expires_at = ?1
         WHERE sync_id = ?2 AND NOT EXISTS (SELECT 1 FROM audit_logs WHERE log_id = ?2)`,
      )
      .bind(isoIn(MAX_RUN_MS, startedAt), sync.id)
      .run();
    if (kept.meta.changes === 0) await endTurn(db, sync.id);
    else await runTurn(db, sync, startedAt);
  }
}

/** The object that runs the manual sync. The generated types do not know the exports of this Worker. */
export const manualSync = () =>
  (
    exports as unknown as { ManualOpenDataSync: DurableObjectNamespace<ManualOpenDataSync> }
  ).ManualOpenDataSync.getByName('only');
