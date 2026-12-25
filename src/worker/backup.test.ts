/**
 * Issue #255 — the weekly database backup, through the scheduled entry of the Worker, against a local D1 and R2.
 * All data is synthetic.
 */
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import cloudflareConfig from '../../cloudflare.config';
import { DATABASE_BACKUP } from './backup';
import worker from './index';
import { givenFacilities, givenSession, givenUser } from './test/accounts';
import { givenImportEvent, givenRecord, resetRecords } from './test/epiRecords';
import { givenCached, resetOpenData, upstreamRecord } from './test/openData';
import { givenRule } from './test/vaccineRules';

/** Sunday 27 December 2026, 03:00 in Thailand. */
const DUE = new Date('2026-12-26T20:00:00.000Z');
const FILE = 'weekly/2026-12-27.sql.gz';

/** Staging has none, so the type allows for that. */
const bucket = env.BACKUPS!;

const runBackup = (bindings = env, dueAt = DUE) =>
  worker.scheduled(
    createScheduledController({ cron: DATABASE_BACKUP, scheduledTime: dueAt }),
    bindings,
  );

const filesKept = async () => (await bucket.list()).objects.map(({ key }) => key);

async function resetDatabase() {
  await resetRecords();
  await resetOpenData();
  await env.DB.prepare('DELETE FROM coverage_goals').run();
  await env.DB.prepare('DELETE FROM legacy_import_receipts').run();
}

let logged: MockInstance<typeof console.error>;

beforeEach(async () => {
  await resetDatabase();
  const files = await filesKept();
  if (files.length > 0) await bucket.delete(files);
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** The events of the backup, with their details read. */
async function backupEvents() {
  const { results } = await env.DB.prepare(
    `SELECT user_id, email, details, ip_address, user_agent FROM audit_logs
     WHERE action = 'backup_database' ORDER BY rowid`,
  ).all<{ details: string }>();
  return results.map(({ details, ...event }) => ({ ...event, ...JSON.parse(details) }));
}

async function backupText(file = FILE) {
  const stored = await bucket.get(file);
  return new Response(stored!.body.pipeThrough(new DecompressionStream('gzip'))).text();
}

/** What `wrangler d1 execute --file` does with a file: a semicolon in a text or a comment ends nothing. */
const statementsOf = (sql: string) => sql.match(/(?:'[^']*'|--[^\n]*|[^;'])+;/g)!;

/** Everything in a database: its schema and, by table, its rows in stored order. */
async function contentsOf(db: D1Database) {
  const { results: schema } = await db
    .prepare(
      `SELECT type, name, tbl_name, sql FROM sqlite_schema
       WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY type, name`,
    )
    .all<{ type: string; name: string }>();
  const rows: Record<string, unknown[]> = {};
  for (const { type, name } of schema) {
    if (type !== 'table') continue;
    rows[name] = (await db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()).results;
  }
  return { schema, rows };
}

/** At least one row in every table, with the values that are easiest to damage. */
async function givenEveryTable() {
  await givenFacilities();
  await givenUser({ name: "ผู้ทดสอบ O'Neil; --\nบรรทัดสอง" });
  await givenSession('U-1');
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO registrations VALUES ('sub-2', 'hash', 'new@example.test', 'ใหม่', '2026')`,
    ),
    env.DB.prepare(`INSERT INTO coverage_goals VALUES (2570, 1, NULL, 'MMR', 92.35, NULL)`),
    env.DB.prepare(`INSERT INTO coverage_goals VALUES (NULL, 4, 1, NULL, 90, '')`),
    env.DB.prepare(
      `INSERT INTO import_batches VALUES
         ('batch-1', '1yr', 2570, 1, 'merge', 'f', '["06422"]', 1, 0, 0, 'boss@example.test', '2026', NULL)`,
    ),
    env.DB.prepare(
      `INSERT INTO legacy_import_receipts VALUES
         ('batch-0', 'Epi_1_Year', '2569', 'sync', '2', '[]', '["06422"]', 'uploading', '2026', '', '', '')`,
    ),
    env.DB.prepare(
      `INSERT INTO dashboard_summaries VALUES
         ('1yr', 2570, 'all', '{"total":3,"view2Coverage":33.3,"view2Passed":1}', '2026')`,
    ),
    env.DB.prepare(`INSERT INTO opendata_sync VALUES (1, 'sync', '2026')`),
  ]);
  // Staff see rules in the order they were stored, which is not the order of their ids
  for (const rule_id of ['rule-Z', 'rule-A', 'rule-M']) {
    await givenRule({ rule_id, display_name: rule_id, metric_key: rule_id });
  }
  await givenRecord();
  await givenRecord({ pid: '0002', is_active: 0, deactivated_by_batch: 'batch-1' });
  await givenRecord({ pid: '', cid: '0000000000001', fields: `{"name":"เด็ก ';\\n"}` });
  await givenImportEvent('2026-12-02T00:00:00.000Z', { age_group: '1yr', fiscal_year: 2570 });
  await givenImportEvent('2026-12-01T00:00:00.000Z', { age_group: null, fiscal_year: null });
  await givenCached('s_epi1', upstreamRecord());
}

it('runs on a schedule that Cloudflare is given', () => {
  expect(cloudflareConfig({ mode: undefined, isPreview: false })).toMatchObject({
    worker: {
      triggers: expect.arrayContaining([{ type: 'scheduled', schedule: DATABASE_BACKUP }]),
    },
  });
});

describe('a backup', () => {
  it('makes an empty database equal to the one it was taken from', async () => {
    await givenEveryTable();
    const before = await contentsOf(env.DB);
    for (const [table, rows] of Object.entries(before.rows)) {
      expect(rows, `${table} needs a row in this test`).not.toHaveLength(0);
    }
    expect(await contentsOf(env.RESTORED)).toEqual({ schema: [], rows: {} });

    await runBackup();
    const statements = statementsOf(await backupText());
    await env.RESTORED.batch(statements.map((statement) => env.RESTORED.prepare(statement)));

    expect(await contentsOf(env.RESTORED)).toEqual(before);
  });

  it('holds every row of a table that takes more than one query, once and in order', async () => {
    await env.DB.prepare(
      `WITH RECURSIVE n (i) AS (SELECT 10000 UNION ALL SELECT i + 1 FROM n WHERE i < 11234)
       INSERT INTO facilities (hoscode, hosname) SELECT i, 'synthetic' FROM n`,
    ).run();
    await env.DB.prepare('DELETE FROM facilities WHERE hoscode = ?').bind('10700').run();

    await runBackup();

    const codes = [...(await backupText()).matchAll(/INTO "facilities" .*VALUES \('(\d+)'/g)];
    expect(codes.map(([, code]) => Number(code))).toEqual(
      Array.from({ length: 1235 }, (_, index) => 10_000 + index).filter((code) => code !== 10_700),
    );
    expect(await backupEvents()).toMatchObject([{ rows: { facilities: 1234 } }]);
  });

  it('writes one event of the system, with counts only', async () => {
    await givenRecord();
    await givenRecord({ pid: '0002' });

    await runBackup();

    const [event, ...others] = await backupEvents();
    expect(others).toEqual([]);
    expect(event).toMatchObject({
      user_id: 'SYSTEM',
      email: 'Cron',
      ip_address: null,
      user_agent: null,
      status: 'success',
      file: FILE,
      too_long: 0,
      rows: { epi_records: 2, users: 0 },
    });
    expect(Object.keys(event.rows).sort()).toEqual(
      Object.keys((await contentsOf(env.DB)).rows).sort(),
    );
  });

  it('keeps a row that is too long for a D1 statement, and says so', async () => {
    const note = 'ก'.repeat(40_000); // 3 bytes each
    await givenRule({ note });
    await runBackup();
    expect(await backupText()).toContain(note);
    expect(await backupEvents()).toMatchObject([{ status: 'success', too_long: 1 }]);
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe('the backups that are kept', () => {
  const weeks = Array.from({ length: 14 }, (_, week) => new Date(+DUE + week * 7 * 86_400_000));

  it('are the 12 most recent', async () => {
    for (const week of weeks) await runBackup(env, week);
    const files = await filesKept();
    expect(files).toHaveLength(12);
    expect(files[0]).toBe('weekly/2027-01-10.sql.gz');
    expect(files.at(-1)).toBe('weekly/2027-03-28.sql.gz');
  });

  it('do not include what somebody else put into the bucket, which is left alone', async () => {
    await bucket.put('before-cutover.sql.gz', 'synthetic');
    for (const week of weeks) await runBackup(env, week);
    expect(await filesKept()).toHaveLength(13);
    expect(await filesKept()).toContain('before-cutover.sql.gz');
  });

  it('are one when Cloudflare runs the same schedule twice', async () => {
    await runBackup();
    await runBackup();
    expect(await filesKept()).toEqual([FILE]);
  });
});

/** The bindings with one method of the database or the bucket replaced. */
const withMethod = (binding: 'DB' | 'BACKUPS', method: string, replacement: unknown) => ({
  ...env,
  [binding]: new Proxy<D1Database | R2Bucket>(binding === 'DB' ? env.DB : bucket, {
    get(target, name) {
      if (name === method) return replacement;
      return (Reflect.get(target, name) as (...args: unknown[]) => unknown).bind(target);
    },
  }),
});

describe('data that changes during a backup', () => {
  /** Writes an Import's worth of change after the records were read, `times` times. */
  function changing(times: number) {
    let changes = 0;
    return withMethod('DB', 'prepare', (sql: string) => {
      const statement = env.DB.prepare(sql);
      if (!sql.includes('FROM "import_batches"') || changes >= times) return statement;
      changes++;
      const change = env.DB.batch([
        env.DB.prepare(
          `INSERT INTO import_batches VALUES
             (?, '1yr', 2570, ?, 'merge', 'f', '[]', 1, 0, 0, 'boss@example.test', '2026', NULL)`,
        ).bind(`batch-${changes}`, changes),
        env.DB.prepare(
          `INSERT INTO audit_logs (log_id, user_id, email, action, details, timestamp)
           VALUES (?, 'U-9', 'boss@example.test', 'synthetic', '', '2026')`,
        ).bind(`event-${changes}`),
      ]);
      return {
        bind: (...values: unknown[]) => ({
          raw: async () => {
            await change;
            return statement.bind(...values).raw();
          },
        }),
      };
    });
  }

  it('is never in it by halves: the backup begins again', async () => {
    await runBackup(changing(1));
    const text = await backupText();
    expect(text).toContain("'batch-1'");
    expect(text).toContain("'event-1'");
    expect(await backupEvents()).toMatchObject([
      { status: 'success', rows: { import_batches: 1, audit_logs: 1 } },
    ]);
  });

  it('fails the backup when it does not stop', async () => {
    await expect(runBackup(changing(Infinity))).rejects.toThrow('kept changing');
    expect(await filesKept()).toEqual([]);
    expect(await backupEvents()).toMatchObject([{ status: 'failure', step: 'read_database' }]);
  });
});

describe('a backup that fails', () => {
  const failing = async () => {
    throw new Error('synthetic failure about 0001 เด็ก จำลอง');
  };

  it.each([
    ['read_database', 'DB', 'prepare'],
    ['write_file', 'BACKUPS', 'put'],
    ['delete_old_backups', 'BACKUPS', 'list'],
  ] as const)(
    'says that it failed at %s, and nothing of the data',
    async (step, binding, method) => {
      await givenRecord();
      let refused = false;
      const bindings = withMethod(binding, method, (...args: never[]) => {
        // The database fails once, so that the failure can be recorded in it
        if (binding === 'DB' && refused) return env.DB.prepare(...(args as unknown as [string]));
        refused = true;
        if (binding === 'DB') throw new Error('synthetic failure about 0001 เด็ก จำลอง');
        return failing();
      });

      await expect(runBackup(bindings)).rejects.toThrow('synthetic failure');

      expect(await backupEvents()).toEqual([
        {
          user_id: 'SYSTEM',
          email: 'Cron',
          ip_address: null,
          user_agent: null,
          status: 'failure',
          step,
        },
      ]);
      expect(logged).toHaveBeenCalledWith(`Database backup: failed at ${step}`, expect.any(Error));
    },
  );

  it('costs no older backup', async () => {
    const weeks = Array.from({ length: 12 }, (_, week) => new Date(+DUE + week * 7 * 86_400_000));
    for (const week of weeks) await runBackup(env, week);
    const before = await filesKept();
    await expect(
      runBackup(withMethod('BACKUPS', 'put', failing), new Date(+DUE + 12 * 7 * 86_400_000)),
    ).rejects.toThrow();
    expect(await filesKept()).toEqual(before);
  });
});
