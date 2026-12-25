// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { reconcile, rejectedRows, type ReadRows, writeSqlFile } from './database';
import { planMigration, type SqlValue } from './plan';
import { type Sheets, syntheticSheets, xlsxOf } from './syntheticWorkbook.testHarness';

const MIGRATIONS = path.resolve(import.meta.dirname, '../../migrations');

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync(MIGRATIONS).sort())
    db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
});

afterEach(() => db.close());

const read: ReadRows = (questions) =>
  questions.map((sql) =>
    db
      .prepare(sql)
      .all()
      .map((row) => Object.values(row) as SqlValue[]),
  );

/** Imports the synthetic export as the wizard does, and gives its plan. */
function imported(change: (sheets: Sheets) => void = () => {}) {
  const sheets = syntheticSheets();
  change(sheets);
  const { plan, problems } = planMigration(xlsxOf(sheets));
  expect([...problems, ...rejectedRows(plan)]).toEqual([]);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'epi-migration-test-'));
  try {
    writeSqlFile(plan, path.join(folder, 'import.sql'));
    db.exec(fs.readFileSync(path.join(folder, 'import.sql'), 'utf8'));
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
  return plan;
}

const mismatches = (plan: ReturnType<typeof imported>) =>
  reconcile(plan, read).filter(({ matches }) => !matches);

it('finds that everything matches, over several pages and with text that looks like SQL', () => {
  const plan = imported((sheets) => {
    const [event] = sheets.audit_logs!;
    sheets.audit_logs = Array.from({ length: 1000 }, (_, index) => ({
      ...event!,
      log_id: `log-${index}`,
      details: `'); DROP TABLE users; --\n"${index}" \\ ;`,
    }));
  });
  expect(mismatches(plan)).toEqual([]);
  expect(reconcile(plan, read)).toContainEqual({
    ...{ table: 'audit_logs', expected: 1000, inD1: 1000, sameHash: 1000, matches: true },
  });
});

it.each([
  ['a changed value', "UPDATE epi_records SET sex = '2' WHERE id = 1", 'epi_records', 4, 3],
  [
    'another goal',
    'UPDATE coverage_goals SET percent = 26 WHERE quarter = 1',
    'coverage_goals',
    3,
    2,
  ],
  ['a lost row', "DELETE FROM audit_logs WHERE log_id = 'log-5'", 'audit_logs', 4, 4],
  ['an added row', "INSERT INTO facilities VALUES ('00003', '', 1)", 'facilities', 3, 2],
  [
    'an empty value that became none',
    "UPDATE audit_logs SET ip_address = '' WHERE rowid = 1",
    'audit_logs',
    5,
    4,
  ],
])('reports a mismatch for %s', (_, change, table, inD1, sameHash) => {
  const plan = imported();
  db.exec(change);
  expect(mismatches(plan)).toEqual([expect.objectContaining({ table, inD1, sameHash })]);
});
