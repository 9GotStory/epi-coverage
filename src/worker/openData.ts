import {
  type OpenDataAnswer,
  type OpenDataSyncAnswer,
  openDataSyncOutcomeSchema,
  type OpenDataSyncStarted,
  openDataTableSchema,
} from '@shared/openData';
import { Hono } from 'hono';
import { requireSuperadmin, requireUser } from './access';
import { yearOf } from './address';
import { auditEvent } from './auditLog';
import type { AppEnv } from './env';
import { selectableFiscalYears } from './fiscalYears';
import { HAND_OVER_MS, manualSync, takeTurn } from './openDataSync';

/**
 * Aggregate HDC OpenData from the cache. Reading is public, as on the GAS backend (ADR-0014). Only the sync
 * asks MOPH (openDataSync.ts), and only a superadmin can start one. No answer carries what MOPH sent for it.
 */
export const openData = new Hono<AppEnv>();

openData.get('/:fiscalYear/:table', async (c) => {
  const fiscalYear = yearOf(c);
  const table = openDataTableSchema.safeParse(c.req.param('table'));
  if (
    !fiscalYear.success ||
    !table.success ||
    !(await selectableFiscalYears(c.env.DB)).includes(fiscalYear.data)
  ) {
    return c.json(
      {
        error: {
          code: 'INVALID_OPENDATA_REQUEST',
          message: 'No such OpenData set or Fiscal Year.',
        },
      },
      400,
    );
  }
  const { results } = await c.env.DB.prepare(
    'SELECT raw_json FROM opendata_cache WHERE table_name = ? AND fiscal_year = ? ORDER BY id',
  )
    .bind(table.data, fiscalYear.data)
    .all<{ raw_json: string }>();
  return c.json<OpenDataAnswer>({ records: results.map((row) => JSON.parse(row.raw_json)) });
});

/**
 * Between two starts by a superadmin, for the whole system: MOPH limits how often it is asked (ADR-0004). A Rate
 * Limit binding counts at most a minute, and each Cloudflare location by itself.
 */
const START_INTERVAL_MS = 5 * 60 * 1000;

openData.use('/sync', requireUser, requireSuperadmin);

type SyncEvent = { log_id: string; details: string; timestamp: string };

/** `null` for an event that a migrated Audit Log holds in another form. */
function outcomeIn(event: SyncEvent | undefined): OpenDataSyncAnswer['last'] {
  if (!event) return null;
  try {
    const outcome = openDataSyncOutcomeSchema.parse(JSON.parse(event.details));
    return { ...outcome, sync_id: event.log_id, finished_at: event.timestamp };
  } catch {
    return null;
  }
}

/** Whether a sync is running, and how the latest one went. */
openData.get('/sync', async (c) => {
  const db = c.env.DB;
  const [state, last] = await db.batch([
    db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM opendata_sync WHERE expires_at > ?) AS running,
           (SELECT max(timestamp) FROM audit_logs AS started
            WHERE action = 'start_opendata_sync' AND NOT EXISTS (
              SELECT 1 FROM audit_logs
              WHERE action = 'sync_opendata' AND timestamp >= started.timestamp)) AS unfinished`,
      )
      .bind(new Date().toISOString()),
    db.prepare(
      `SELECT log_id, details, timestamp FROM audit_logs WHERE action = 'sync_opendata'
       ORDER BY timestamp DESC, rowid DESC LIMIT 1`,
    ),
  ]);
  const { running, unfinished } = state!.results[0] as {
    running: 0 | 1;
    unfinished: string | null;
  };
  return c.json<OpenDataSyncAnswer>({
    running: running === 1,
    last: outcomeIn(last!.results[0] as SyncEvent | undefined),
    unfinished_start: running ? null : unfinished,
  });
});

/** Starts a sync and answers without waiting for it. */
openData.post('/sync', async (c) => {
  const db = c.env.DB;
  const { id, email } = c.var.user;
  const syncId = crypto.randomUUID();
  const now = new Date();
  const lastStart = `SELECT max(timestamp) FROM audit_logs WHERE action = 'start_opendata_sync'`;
  // One transaction, so what it reads first is why the sync did not get its turn
  const [before, taken] = await db.batch([
    db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM opendata_sync WHERE expires_at > ?) AS running,
           (${lastStart}) AS last_start`,
      )
      .bind(now.toISOString()),
    takeTurn(db, syncId, now.getTime(), HAND_OVER_MS, {
      sql: `coalesce((${lastStart}), '') <= ?`,
      params: [new Date(now.getTime() - START_INTERVAL_MS).toISOString()],
    }),
    auditEvent(c, { id, email }, 'start_opendata_sync', JSON.stringify({ sync_id: syncId }), now, {
      sql: 'EXISTS (SELECT 1 FROM opendata_sync WHERE sync_id = ?)',
      params: [syncId],
    }),
  ]);

  if (taken!.meta.changes === 0) {
    const { running, last_start } = before!.results[0] as { running: 0 | 1; last_start: string };
    if (running) {
      const message = 'An OpenData sync is running already.';
      return c.json({ error: { code: 'OPENDATA_SYNC_RUNNING', message } }, 409);
    }
    const waitMs = Date.parse(last_start) + START_INTERVAL_MS - now.getTime();
    c.header('Retry-After', String(Math.ceil(waitMs / 1000)));
    const message = 'An OpenData sync was started less than 5 minutes ago.';
    return c.json({ error: { code: 'OPENDATA_SYNC_TOO_SOON', message } }, 429);
  }

  // If this fails, the turn stays: the object may have begun, and only its answer was lost
  await manualSync().start({ id: syncId, actor: { id, email } });
  return c.json<OpenDataSyncStarted>({ sync_id: syncId }, 202);
});
