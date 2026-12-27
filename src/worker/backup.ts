import type { BackupStep } from '@shared/backupStatus';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { backgroundEvent, SYSTEM } from './auditLog';

/**
 * Writes the whole database to a private R2 bucket (docs/deployment.md), as SQL that builds it again in an empty
 * one. D1 itself can go back only 30 days.
 */

/**
 * The Cron Trigger, as in cloudflare.config.ts: on Sunday at 03:00 in Thailand. The OpenData sync is over by then,
 * and nobody is at work.
 */
export const DATABASE_BACKUP = '0 20 * * SAT';

const FOLDER = 'weekly/';
const BACKUPS_KEPT = 12;

const ROWS_PER_QUERY = 500;
/** What D1 accepts in one statement, in bytes. */
const LONGEST_STATEMENT = 100_000;
/** How often to begin again when the data changes meanwhile. */
const ATTEMPTS = 3;

type SchemaEntry = { type: string; name: string; sql: string };

/** Everything the migrations made, in that order. The tables of SQLite and D1 themselves are left out. */
const readSchema = async (db: D1Database) =>
  (
    await db
      .prepare(
        `SELECT type, name, sql FROM sqlite_schema
         WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY rowid`,
      )
      .all<SchemaEntry>()
  ).results;

/** The rows of a table as INSERT statements, in stored order: Vaccine Rules are shown in it. */
async function* insertsOf(db: D1Database, table: string) {
  const { results: columns } = await db
    .prepare(`PRAGMA table_info("${table}")`)
    .all<{ name: string }>();
  const names = columns.map(({ name }) => `"${name}"`);
  const page = db.prepare(
    `SELECT rowid, ${names.map((name) => `quote(${name})`).join(', ')} FROM "${table}"
     WHERE rowid > ? ORDER BY rowid LIMIT ${ROWS_PER_QUERY}`,
  );
  let last = Number.MIN_SAFE_INTEGER;
  for (;;) {
    const rows = await page.bind(last).raw<[number, ...string[]]>();
    yield rows.map(
      ([, ...values]) =>
        `INSERT INTO "${table}" (${names.join(', ')}) VALUES (${values.join(', ')});\n`,
    );
    if (rows.length < ROWS_PER_QUERY) return;
    last = rows.at(-1)![0];
  }
}

/** How many rows of each table were written, and how many of them D1 will not take back as they are. */
type Counts = { rows: Record<string, number>; too_long: number };

async function* dump(db: D1Database, counts: Counts) {
  const schema = await readSchema(db);
  const tables = schema.filter(({ type }) => type === 'table');
  yield 'PRAGMA defer_foreign_keys = on;\n';
  for (const { sql } of tables) yield `${sql};\n`;
  for (const { name } of tables) {
    counts.rows[name] = 0;
    for await (const inserts of insertsOf(db, name)) {
      counts.rows[name] += inserts.length;
      counts.too_long += inserts.filter(
        (insert) => new TextEncoder().encode(insert).length > LONGEST_STATEMENT,
      ).length;
      yield inserts.join('');
    }
  }
  for (const { type, sql } of schema) if (type !== 'table') yield `${sql};\n`;
}

/**
 * Whatever the app changes in the data, it writes an event with it, so this tells whether the data changed. Only
 * the daily Summary Regeneration writes none, and it is over hours before a backup begins.
 */
const lastEvent = (db: D1Database) =>
  db.prepare('SELECT max(rowid) AS last FROM audit_logs').first<number>('last');

/** The compressed dump. It takes many queries, so one that saw the data change is thrown away. */
async function snapshot(db: D1Database) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const counts: Counts = { rows: {}, too_long: 0 };
    const before = await lastEvent(db);
    const parts = dump(db, counts);
    // Compressed as it is read: the whole text could outgrow the memory of a Worker
    const body = await new Response(
      new ReadableStream<string>({
        async pull(controller) {
          const { done, value } = await parts.next();
          if (done) controller.close();
          else controller.enqueue(value);
        },
      })
        .pipeThrough(new TextEncoderStream())
        .pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer();
    if ((await lastEvent(db)) === before) return { body, counts };
  }
  throw new Error('The data kept changing');
}

/** The names are dates, and R2 lists names in order. */
async function deleteOldBackups(bucket: R2Bucket) {
  const { objects } = await bucket.list({ prefix: FOLDER });
  const old = objects.slice(0, -BACKUPS_KEPT).map(({ key }) => key);
  if (old.length > 0) await bucket.delete(old);
}

/** The weekly backup. */
export async function backUpOnSchedule({ DB: db, BACKUPS: bucket }: Cloudflare.Env, dueAt: Date) {
  if (!bucket) throw new Error('This environment has no bucket for backups (cloudflare.config.ts)');
  const record = (details: object) =>
    backgroundEvent(
      db,
      SYSTEM,
      crypto.randomUUID(),
      'backup_database',
      JSON.stringify(details),
      new Date(),
    ).run();

  const file = `${FOLDER}${thaiCalendarDay(dueAt)}.sql.gz`;
  let step: BackupStep = 'read_database';
  let counts: Counts;
  try {
    const taken = await snapshot(db);
    counts = taken.counts;
    step = 'write_file';
    await bucket.put(file, taken.body, { httpMetadata: { contentType: 'application/gzip' } });
    // Last, so that a week without a new backup never costs an old one
    step = 'delete_old_backups';
    await deleteOldBackups(bucket);
  } catch (error) {
    console.error(`Database backup: failed at ${step}`, error);
    await record({ status: 'failure', step });
    throw error;
  }
  if (counts.too_long > 0) {
    console.error(`Database backup: ${counts.too_long} rows are too long for D1 to import`);
  }
  await record({ status: 'success', file, ...counts });
}
