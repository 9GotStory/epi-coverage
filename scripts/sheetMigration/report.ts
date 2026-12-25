import type { TableResult } from './database.ts';
import type { Plan } from './plan.ts';
import type { Problem } from './workbook.ts';

/** Text for the operator. It has counts and places only, so that it can go into a public issue. */

const MOST_PROBLEMS = 50;

const aligned = (rows: string[][]) => {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows
    .map((row) =>
      row
        .map((cell, column) =>
          /^\d+$/.test(cell) ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!),
        )
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
};

export function problemReport(problems: Problem[]) {
  const lines = problems
    .slice(0, MOST_PROBLEMS)
    .map(({ sheet, row, column, reason }) =>
      [sheet, row && `row ${row}`, column].filter(Boolean).join(', ').concat(`: ${reason}`),
    );
  if (problems.length > MOST_PROBLEMS) lines.push(`… and ${problems.length - MOST_PROBLEMS} more.`);
  return [
    `STOPPED. Nothing was written. Problems: ${problems.length}`,
    'Correct them in Google Sheets, export the file again and repeat the check.',
    '',
    ...lines,
  ].join('\n');
}

export function planReport({ sheets, tables, notes }: Plan) {
  const leftBehind = sheets.flatMap((sheet) =>
    [...sheet.leftBehind].map(([reason, count]) => `- ${sheet.sheet}: ${count} (${reason})`),
  );
  return [
    aligned([
      ['Sheet', 'Rows', 'Migrated', 'Left behind'],
      ...sheets.map(({ sheet, rows, migrated }) =>
        [sheet, rows, migrated, rows - migrated].map(String),
      ),
    ]),
    '',
    aligned([
      ['Table in D1', 'Rows'],
      ...tables.map(({ name, rows }) => [name, String(rows.length)]),
    ]),
    ...(leftBehind.length ? ['', 'Left behind:', ...leftBehind] : []),
    ...(notes.length ? ['', 'Please note:', ...notes.map((note) => `- ${note}`)] : []),
  ].join('\n');
}

export function reconciliationReport(plan: Plan, results: TableResult[], database: string) {
  const matches = results.every((result) => result.matches);
  const leftBehind = plan.sheets.reduce((sum, { rows, migrated }) => sum + rows - migrated, 0);
  return [
    `Reconciliation of ${database} with the exported spreadsheet, ${new Date().toISOString()}`,
    '',
    planReport(plan),
    '',
    aligned([
      ['Table in D1', 'Expected', 'In D1', 'Same hash', 'Result'],
      ...results.map(({ table, expected, inD1, sameHash, matches }) => [
        ...[table, String(expected), String(inD1), String(sameHash)],
        matches ? 'match' : 'MISMATCH',
      ]),
    ]),
    '',
    matches
      ? `RESULT: MATCH. Every row in D1 has the same SHA-256 hash as the row of the spreadsheet. Rows left behind, as listed above: ${leftBehind}`
      : 'RESULT: MISMATCH. Do not use this database.',
  ].join('\n');
}
