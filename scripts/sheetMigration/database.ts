import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Plan, PlannedTable, SqlValue } from './plan.ts';
import type { Problem } from './workbook.ts';

/** The planned rows as SQL, and the proof that D1 holds exactly them. */

const MIGRATIONS = path.resolve(import.meta.dirname, '../../migrations');

/** What D1 accepts in one statement, in bytes. */
const LONGEST_STATEMENT = 100_000;

const quoted = (value: SqlValue) => {
  if (value === null) return 'NULL';
  return typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`;
};

const insertOf = ({ name, columns }: PlannedTable, values: SqlValue[]) =>
  `INSERT INTO ${name} (${columns.join(', ')}) VALUES (${values.map(quoted).join(', ')});`;

/**
 * Writes the plan into an empty database in memory that has the same migrations, so that every rule of D1
 * decides before anything reaches it. SQLite names the rule that a row breaks, never its values.
 */
export function rejectedRows({ tables }: Plan): Problem[] {
  const problems: Problem[] = [];
  const db = new DatabaseSync(':memory:');
  try {
    for (const file of fs.readdirSync(MIGRATIONS).sort())
      if (file.endsWith('.sql')) db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
    db.exec('BEGIN');
    for (const table of tables) {
      const insert = db.prepare(
        `INSERT INTO ${table.name} (${table.columns.join(', ')})
         VALUES (${table.columns.map(() => '?').join(', ')})`,
      );
      for (const { values, source } of table.rows) {
        if (Buffer.byteLength(insertOf(table, values)) > LONGEST_STATEMENT)
          problems.push({
            ...source,
            reason: 'the row is longer than the 100,000 bytes D1 accepts',
          });
        try {
          insert.run(...values);
        } catch (error) {
          const reason = (error as Error).message.replaceAll(/\s+/g, ' ');
          problems.push({ ...source, reason: `the database refuses the row (${reason})` });
        }
      }
    }
  } finally {
    db.close();
  }
  return problems;
}

export function writeSqlFile({ tables }: Plan, file: string) {
  const output = fs.openSync(file, 'wx', 0o600);
  try {
    for (const table of tables)
      for (const { values } of table.rows) fs.writeSync(output, `${insertOf(table, values)}\n`);
  } finally {
    fs.closeSync(output);
  }
}

/** The same for a planned row and for one read from D1. */
const hashOf = (table: string, values: SqlValue[]) =>
  createHash('sha256')
    .update(JSON.stringify([table, ...values]))
    .digest('hex');

export interface TableResult {
  table: string;
  expected: number;
  inD1: number;
  /** Rows of D1 with the hash of the planned row in the same place. */
  sameHash: number;
  matches: boolean;
}

/** Asks D1 several questions at once, and gives the rows of each. */
export type ReadRows = (questions: string[]) => SqlValue[][][];

const ROWS_PER_PAGE = 500;

/** One page of every table in each question, because a question takes far longer than its answer. */
export function reconcile({ tables }: Plan, read: ReadRows): TableResult[] {
  const progress = tables.map((table) => ({ table, last: 0, inD1: 0, sameHash: 0, done: false }));
  for (;;) {
    const unfinished = progress.filter(({ done }) => !done);
    if (unfinished.length === 0) break;
    // Rows were numbered in the order in which they were written, which some pages of the app show
    const pages = read(
      unfinished.map(
        ({ table: { name, columns }, last }) =>
          `SELECT rowid, ${columns.join(', ')} FROM ${name}
           WHERE rowid > ${last} ORDER BY rowid LIMIT ${ROWS_PER_PAGE}`,
      ),
    );
    unfinished.forEach((one, index) => {
      const page = pages[index]!;
      for (const [rowid, ...values] of page) {
        const planned = one.table.rows[one.inD1++];
        if (planned && hashOf(one.table.name, planned.values) === hashOf(one.table.name, values))
          one.sameHash++;
        one.last = Number(rowid);
      }
      one.done = page.length < ROWS_PER_PAGE;
    });
  }
  return progress.map(({ table, inD1, sameHash }) => {
    const expected = table.rows.length;
    const matches = inD1 === expected && sameHash === expected;
    return { table: table.name, expected, inD1, sameHash, matches };
  });
}
