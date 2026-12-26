import type { BackupStatus, BackupStep } from '@shared/backupStatus';
import { Hono } from 'hono';
import { requireSuperadmin, requireUser } from './access';
import type { AppEnv } from './env';

/** One weekly run, and a day of slack. */
const LONGEST_GAP_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * Whether the weekly backup (backup.ts) works. Nobody is notified of a failure, so `/admin` shows it (Issue #302).
 * It is read from the Audit Log: no route reads the bucket.
 */
export const backupStatus = new Hono<AppEnv>();

backupStatus.use(requireUser, requireSuperadmin);

type LatestRun = { timestamp: string; failed_step: BackupStep | null };
type Times = { last_backup: string | null; database_since: string };

async function statusAt(db: D1Database, now: number): Promise<BackupStatus> {
  const [runs, times] = await db.batch([
    db.prepare(
      `SELECT timestamp, details ->> 'step' AS failed_step FROM audit_logs
       WHERE action = 'backup_database' ORDER BY timestamp DESC, rowid DESC LIMIT 1`,
    ),
    // A run that failed only at the old files has written a new one
    db.prepare(
      `SELECT
         (SELECT max(timestamp) FROM audit_logs WHERE action = 'backup_database'
            AND (details ->> 'status' = 'success' OR details ->> 'step' = 'delete_old_backups')
         ) AS last_backup,
         (SELECT strftime('%Y-%m-%dT%H:%M:%SZ', min(applied_at)) FROM d1_migrations) AS database_since`,
    ),
  ]);
  const latest = runs!.results[0] as LatestRun | undefined;
  const { last_backup, database_since } = times!.results[0] as Times;
  const isRecent = (time: string) => now - Date.parse(time) <= LONGEST_GAP_MS;

  if (latest?.failed_step && isRecent(latest.timestamp)) {
    return {
      state: 'failed',
      step: latest.failed_step,
      failed_at: latest.timestamp,
      last_backup,
    };
  }
  if (last_backup && isRecent(last_backup)) return { state: 'ok', last_backup };
  if (!latest && isRecent(database_since)) return { state: 'waiting' };
  return { state: 'overdue', last_backup };
}

backupStatus.get('/', async (c) =>
  c.json<BackupStatus>(c.env.BACKUPS ? await statusAt(c.env.DB, Date.now()) : { state: 'none' }),
);
