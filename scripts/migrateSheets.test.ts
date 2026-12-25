// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACCOUNT_ID, developerCommand, PRODUCTION_ID } from './developerCommand.testHarness';
import {
  STUCK,
  type Sheets,
  syntheticSheets,
  xlsxOf,
} from './sheetMigration/syntheticWorkbook.testHarness';

const DATABASE = 'epi-coverage-production';

// Stands in for Wrangler: it imports the file into the "remote" production database, all of it or nothing.
const FAKE_WRANGLER = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const state = process.env.FAKE_STATE;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(state, 'wrangler-calls'), args.join(' ') + '\\n');
if (args[0] === 'whoami') {
  console.log(JSON.stringify({ loggedIn: true, accounts: [{ id: '${ACCOUNT_ID}' }] }));
} else if (args[0] === 'd1') {
  const file = path.resolve(args.find((arg) => arg.startsWith('--file=')).slice(7));
  const modes = [path.dirname(file), file].map((one) => (fs.statSync(one).mode & 0o777).toString(8));
  fs.writeFileSync(path.join(state, 'import'), JSON.stringify({ file, modes }));
  if (process.env.FAKE_SIGNAL) { // as when the terminal closes: both processes get it
    process.kill(process.ppid, process.env.FAKE_SIGNAL);
    process.kill(process.pid, process.env.FAKE_SIGNAL);
  }
  if (process.env.FAKE_IMPORT === 'refused') {
    console.error('Failed: /accounts/${ACCOUNT_ID}/d1/database/${PRODUCTION_ID}: ' + fs.readFileSync(file, 'utf8'));
    process.exit(1);
  }
  const [stored] = fs.globSync(path.join(state, 'production/**/miniflare-D1DatabaseObject/*.sqlite'))
    .filter((name) => !name.endsWith('metadata.sqlite'));
  const db = new DatabaseSync(stored);
  db.exec('BEGIN;' + fs.readFileSync(file, 'utf8') + (process.env.FAKE_IMPORT ?? '') + 'COMMIT;');
  db.close();
}
`;

const command = developerCommand('migrateSheets.ts');
const wizard = developerCommand('migrate-sheets.sh');

/** What must never be shown: people, their addresses, and the ids of the account and the database. */
const SENSITIVE = /จำลอง|example\.test|0000000000|synthetic-token|00001|[0-9a-f]{32}|5555/;

function prepare(home: string, change: (sheets: Sheets) => void = () => {}) {
  const wrangler = path.join(home, 'wrangler');
  fs.writeFileSync(wrangler, FAKE_WRANGLER, { mode: 0o755 });
  const sheets = syntheticSheets();
  change(sheets);
  const file = path.join(home, 'export.xlsx');
  fs.writeFileSync(file, xlsxOf(sheets));
  return {
    file,
    env: { WRANGLER_BIN: wrangler, TZ: 'America/New_York', CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
  };
}

// Each run starts many processes, which is slow on a busy CI runner.
describe('the migration command', { timeout: 60_000 }, () => {
  let file: string;
  let env: Record<string, string>;

  beforeEach(() => {
    ({ file, env } = prepare(command.home()));
  });

  const read = (name: string) => fs.readFileSync(path.join(command.home(), name), 'utf8');
  const write = (more = {}) =>
    command.run(['write', file, '--database', DATABASE], { ...env, ...more });
  const count = (table: string) =>
    command.rows('production', `SELECT count(*) FROM ${table}`)[0]![0];

  it('writes the export to an empty database and proves that it matches', () => {
    command.forget('production'); // a new database has no tables yet
    const { status, output } = write();

    expect(output).toContain('RESULT: MATCH');
    expect(status).toBe(0);
    expect(output).toMatch(/audit_logs +5 +5 +5 +match/);
    expect(output).toMatch(/epi_records +4 +4 +4 +match/);
    expect(output).not.toMatch(SENSITIVE);
    expect(
      command.rows('production', 'SELECT log_id, timestamp FROM audit_logs ORDER BY rowid')[1],
    ).toEqual(['log-2', '2026-11-19T02:00:00.000Z']);
    expect(
      command.rows(
        'production',
        "SELECT hoscode, birth, fields ->> 'lname' FROM epi_records LIMIT 1",
      ),
    ).toEqual([['06422', '2024-10-31', "O'จำลอง"]]);
    expect(
      command.rows(
        'production',
        `SELECT status FROM legacy_import_receipts WHERE batch_id = '${STUCK}'`,
      ),
    ).toEqual([['uploading']]);
    expect(command.rows('production', 'SELECT count(*) FROM import_batches')).toEqual([[2]]);
    expect(count('sessions')).toBe(0);

    // No value was on a command line, and the file that Wrangler read is gone
    expect(command.calls() + read('wrangler-calls')).not.toMatch(/จำลอง|example\.test|06422/);
    const { file: imported, modes } = JSON.parse(read('import'));
    expect(modes).toEqual(['700', '600']);
    expect(fs.existsSync(path.dirname(imported))).toBe(false);
  });

  it('writes nothing when any table has a row, also one that the migration never fills', () => {
    command.inDatabase('production', (db) =>
      db.exec("INSERT INTO registrations VALUES ('g', 'h', '', '', '')"),
    );
    const { status, output } = write();
    expect(status).toBe(1);
    expect(output).toContain('is not empty. Nothing was written.');
    expect(count('epi_records')).toBe(0);
  });

  it('writes nothing when the export has a problem, and says where it is', () => {
    ({ file, env } = prepare(command.home(), (sheets) => {
      sheets.Epi_1_Year![0]!.hoscode = 6422;
      sheets.Epi_1_Year![0]!.birth = 45596;
    }));
    const { status, output } = write();
    expect(status).toBe(1);
    expect(output).toContain('Epi_1_Year, row 2, hoscode: the Facility Code lost a leading zero');
    expect(output).toContain('Epi_1_Year, row 2, birth: the date did not survive the export');
    expect(output).not.toMatch(SENSITIVE);
    expect(output).not.toMatch(/6422|45596/);
    expect(command.calls()).toBe('');
  });

  it('says so when the import fails, and repeats nothing of what Wrangler said', () => {
    const { status, output } = write({ FAKE_IMPORT: 'refused' });
    expect(status).toBe(1);
    expect(output).toContain('is still empty');
    expect(output).not.toMatch(SENSITIVE);
    expect(fs.existsSync(path.dirname(JSON.parse(read('import')).file))).toBe(false);
  });

  it.each(['SIGINT', 'SIGHUP', 'SIGTERM'])('leaves no file behind after %s', (signal) => {
    const { status } = write({ FAKE_SIGNAL: signal });
    expect(status).toBe(1);
    expect(fs.existsSync(path.dirname(JSON.parse(read('import')).file))).toBe(false);
  });

  it('fails when D1 does not hold what the export says', () => {
    const { status, output } = write({
      FAKE_IMPORT: "UPDATE epi_records SET sex = '2' WHERE id = 1;",
    });
    expect(status).toBe(1);
    expect(output).toMatch(/epi_records +4 +4 +3 +MISMATCH/);
    expect(output).toContain('RESULT: MISMATCH');
    expect(output).not.toMatch(SENSITIVE);
  });

  it('refuses staging, an unknown database and a file with another name', () => {
    const refused = (args: string[]) => {
      const { status, output } = command.run(args, env);
      expect(status).toBe(1);
      return output;
    };
    expect(refused(['write', file, '--database', 'epi-coverage-staging'])).toContain('synthetic');
    expect(refused(['write', file, '--database', 'epi-coverage'])).toContain('no database named');
    expect(refused(['check', `${file}.copy`])).toContain('.xlsx');
    expect(refused(['write', file])).toContain('Usage');
    env = { ...env, CLOUDFLARE_ACCOUNT_ID: '' };
    expect(refused(['write', file, '--database', DATABASE])).toContain('CLOUDFLARE_ACCOUNT_ID');
    expect(command.calls()).not.toMatch(/raw|migrations/);
  });
});

describe('the migration wizard', { timeout: 60_000 }, () => {
  const reports = () => fs.globSync(path.join(wizard.home(), 'export-reconciliation-*.txt'));
  const answers = (file: string) => [
    '', // ready to start
    '', // signed in, the database is empty
    'y', // the time zone is Bangkok
    `'${file}'`, // as a terminal pastes a dragged file
    'y', // the numbers are right
    '', // Wrangler is signed in
    'y', // write
    '', // read the report
    'y', // sign Wrangler out
  ];

  it('migrates an export, and compares again when it is run again', () => {
    const { file, env } = prepare(wizard.home());
    const { status, output } = wizard.run([], env, answers(file));

    expect(output).toContain('RESULT: MATCH');
    expect(status).toBe(0);
    expect(fs.readFileSync(reports()[0]!, 'utf8')).toContain('RESULT: MATCH');
    expect(output).not.toMatch(SENSITIVE);
    expect(wizard.rows('production', 'SELECT count(*) FROM epi_records')).toEqual([[4]]);

    const again = wizard.run([], env, ['', 'y', file]);
    expect(again.output).toContain('already has data');
    expect(again.output).toContain('RESULT: MATCH');
    expect(again.status).toBe(0);
  });

  it.each([
    ['the time zone is another one', 2, 'n'],
    ['nobody confirms the writing', 6, ''],
  ])('writes nothing when %s', (_, position, answer) => {
    const { file, env } = prepare(wizard.home());
    const { status } = wizard.run([], env, answers(file).with(position, answer));
    expect(status).toBe(1);
    expect(wizard.rows('production', 'SELECT count(*) FROM users')).toEqual([[0]]);
  });

  it('stops at an export with a problem', () => {
    const { file, env } = prepare(wizard.home(), (sheets) => {
      sheets.epi_import_batches![0]!.status = 'undoing';
    });
    const { status, output } = wizard.run([], env, answers(file));
    expect(status).toBe(1);
    expect(output).toContain('an Import Undo is unfinished');
    expect(reports()).toEqual([]);
  });
});

it('can never commit an export', () => {
  const ignored = execFileSync('git', ['check-ignore', 'export.xlsx', 'docs/EPI export (1).xlsx'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    encoding: 'utf8',
  });
  expect(ignored.trim().split('\n')).toHaveLength(2);
});
