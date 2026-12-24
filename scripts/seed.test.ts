// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, developerCommand, OTHER_ID, STAGING_ID } from './developerCommand.testHarness';

const { run: seed, calls, inDatabase, rows, forget } = developerCommand('seed.ts');

const recordsPerScope = (database: string) =>
  rows(
    database,
    `SELECT fiscal_year, age_group, count(*), sum(is_active) FROM epi_records
     GROUP BY 1, 2 ORDER BY 1, 2`,
  );
const SEEDED = [
  ...['2569', '2570'].flatMap((year) => [
    [Number(year), '1yr', 9, 8],
    [Number(year), '2yr', 9, 8],
    [Number(year), '3yr', 9, 8],
    [Number(year), '5yr', 8, 7],
  ]),
];
const YEAR = ['--fiscal-year', '2570'];

// Each run starts several processes, which is slow on a busy CI runner.
describe('synthetic seed command', { timeout: 120_000 }, () => {
  it('writes records of every Age Group for a Fiscal Year and the one before it', () => {
    const { status, output } = seed(YEAR);

    expect(status, output).toBe(0);
    expect(recordsPerScope('local')).toEqual(SEEDED);
    expect(rows('local', 'SELECT DISTINCT hoscode FROM epi_records ORDER BY 1')).toEqual([
      ['00002'],
      ['06422'],
    ]);
    expect(
      rows(
        'local',
        `SELECT count(*) FROM epi_records, json_each(fields)
         WHERE json_each.type <> 'text' OR typeof(pid) <> 'text' OR birth <> date(birth)`,
      ),
    ).toEqual([[0]]);
    expect(
      rows(
        'local',
        `SELECT count(*), count(DISTINCT age_group || fiscal_year) FROM audit_logs
         WHERE action = 'cleanup_epi_data'`,
      ),
    ).toEqual([[8, 8]]);
  });

  it('replaces its own records on the next run, and touches nothing else', () => {
    inDatabase('local', (db) =>
      db.exec(`
        INSERT INTO facilities (hoscode, hosname, is_active) VALUES ('06422', 'ชื่อที่ตั้งไว้', 0);
        INSERT INTO epi_records (age_group, fiscal_year, hoscode, pid, cid, sex, birth, check_vhid,
                                 fields, is_active, batch_id, last_seen_batch)
          VALUES ('1yr', 2570, '06422', '77', '', '1', '2025-10-15', '', '{}', 1, 'other', 'other');
      `),
    );
    seed(YEAR);
    inDatabase('local', (db) =>
      db.exec("UPDATE epi_records SET is_active = 0 WHERE batch_id <> 'other'"),
    );

    const { status, output } = seed(YEAR);

    expect(status, output).toBe(0);
    expect(
      rows('local', "SELECT pid, is_active FROM epi_records WHERE batch_id = 'other'"),
    ).toEqual([['77', 1]]);
    inDatabase('local', (db) => db.exec("DELETE FROM epi_records WHERE batch_id = 'other'"));
    expect(recordsPerScope('local')).toEqual(SEEDED);
    expect(rows('local', 'SELECT count(*) FROM audit_logs')).toEqual([[8]]);
    expect(
      rows('local', "SELECT hosname, is_active FROM facilities WHERE hoscode = '06422'"),
    ).toEqual([['ชื่อที่ตั้งไว้', 0]]);
  });

  it('writes to staging only when asked, and shows no id of Cloudflare', () => {
    const { status, output } = seed([...YEAR, '--staging']);

    expect(status, output).toBe(0);
    expect(output).not.toContain(STAGING_ID);
    expect(recordsPerScope('staging')).toEqual(SEEDED);
    expect(recordsPerScope('local')).toEqual([]);
  });

  it('touches no remote database unless its name is exactly epi-coverage-staging', () => {
    const { status, output } = seed(['--staging'], {
      FAKE_DATABASES: JSON.stringify([{ uuid: OTHER_ID, name: 'epi-coverage-production' }]),
    });

    expect(status).toBe(1);
    expect(output).not.toContain(OTHER_ID);
    expect(calls()).not.toContain('d1 raw');
  });

  it('shows no id when Cloudflare fails at writing', () => {
    const { status, output } = seed(['--staging'], { FAKE_OUTAGE: '--batch' });

    expect(status).toBe(1);
    expect(output).toContain('cf auth whoami');
    expect(output).not.toContain(ACCOUNT_ID);
    expect(output).not.toContain(STAGING_ID);
  });

  it('says how to bring a local database up to date', () => {
    forget('local');

    const { status, output } = seed(YEAR);

    expect(status).toBe(1);
    expect(output).toContain('pnpm db:migrate:local');
  });

  it.each([
    ['production', ['--production']],
    ['a Fiscal Year of the Gregorian calendar', ['--fiscal-year', '2027']],
    ['another environment', ['--staging', 'production']],
  ])('refuses %s before calling anything', (_, args) => {
    const { status, output } = seed(args);

    expect(status).toBe(1);
    expect(output).toContain('Usage: pnpm seed');
    expect(calls()).toBe('');
  });
});
