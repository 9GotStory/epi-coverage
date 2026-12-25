import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { onCloudflare, Refusal, runCommand } from './developerDatabase.ts';
import { type ReadRows, reconcile, rejectedRows, writeSqlFile } from './sheetMigration/database.ts';
import { type Plan, planMigration, type SqlValue } from './sheetMigration/plan.ts';
import { planReport, problemReport, reconciliationReport } from './sheetMigration/report.ts';
import { runCf } from './syntheticSession.ts';

/**
 * Moves the data of the GAS platform from an exported spreadsheet to an empty D1 database (docs/deployment.md,
 * Issue #257). `scripts/migrate-sheets.sh` asks the questions and runs these commands.
 */

const USAGE = `Usage: node scripts/migrateSheets.ts <command>
  check <file.xlsx>                             says whether the export can be migrated
  status --database <name>                      says "empty" or "not empty"
  write <file.xlsx> --database <name>           writes it to an empty database, then reconciles
  reconcile <file.xlsx> --database <name>       compares the database with the export again`;

/** Staging is for synthetic data only, and its deploy token is in GitHub. */
const NEVER = 'epi-coverage-staging';

/** `cf` cannot import a file yet. Pinned, so that every run uses the same one. */
const WRANGLER = 'wrangler@4.177.0';

function planOf(file: string): Plan {
  // The ignore rule of this repository goes by the name
  if (!/\.xlsx$/i.test(file)) throw new Refusal('The export has to be a file that ends in .xlsx.');
  let content: Buffer;
  try {
    content = fs.readFileSync(file);
  } catch {
    throw new Refusal('The file cannot be read. Check the path.');
  }
  let result: ReturnType<typeof planMigration>;
  try {
    result = planMigration(content);
  } catch {
    throw new Refusal('The file cannot be read as a spreadsheet. Export it again.');
  }
  const { plan, problems } = result;
  const reported = new Set(problems.map(({ sheet, row }) => `${sheet} ${row}`));
  problems.push(...rejectedRows(plan).filter(({ sheet, row }) => !reported.has(`${sheet} ${row}`)));
  if (problems.length) throw new Refusal(problemReport(problems));
  return plan;
}

function databaseNamed(name: string | undefined): string {
  if (!name) throw new Refusal(USAGE);
  if (name === NEVER) throw new Refusal(`${NEVER} is for synthetic data only.`);
  const databases = onCloudflare(
    () => JSON.parse(runCf(['d1', 'list', '--name', name])) as { uuid: string; name: string }[],
  );
  const database = databases.find((one) => one.name === name); // `--name` only searches
  if (!database) throw new Refusal(`Your Cloudflare account has no database named ${name}.`);
  return database.uuid;
}

/** Only questions are on the command line, and they never have a value from the spreadsheet. */
const readerOf =
  (id: string): ReadRows =>
  (questions) =>
    onCloudflare(() => {
      const batch = JSON.stringify(questions.map((sql) => ({ sql })));
      const answers = JSON.parse(runCf(['d1', 'raw', id, '--batch', batch])) as {
        results: { rows: SqlValue[][] };
      }[];
      return questions.map((_, index) => answers[index]!.results.rows);
    });

/** Looks into every table there is, also into one that this app does not know. */
function isEmpty(read: ReadRows) {
  const [tables] = read([
    `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'
       AND name NOT GLOB '_cf_*' AND name <> 'd1_migrations'`,
  ]);
  if (tables!.length === 0) return true;
  return read(tables!.map(([name]) => `SELECT EXISTS (SELECT 1 FROM "${String(name)}")`)).every(
    ([row]) => row![0] === 0,
  );
}

const SIGNALS = ['SIGINT', 'SIGHUP', 'SIGTERM'] as const;

function importFile(database: string, plan: Plan) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'epi-migration-')); // only its owner can open it
  // Ctrl-C or a closed terminal also stops Wrangler, and then the file still has to go
  const wait = () => {};
  for (const signal of SIGNALS) process.on(signal, wait);
  try {
    writeSqlFile(plan, path.join(folder, 'import.sql'));
    const [command, first] = process.env.WRANGLER_BIN // tests set WRANGLER_BIN
      ? [process.env.WRANGLER_BIN, []]
      : ['pnpm', ['dlx', WRANGLER]];
    // Outside the repository, so that Wrangler finds no configuration. What it says can have ids and values.
    execFileSync(
      command,
      [...first, 'd1', 'execute', database, '--remote', '--yes', '--file=import.sql'],
      {
        cwd: folder,
        stdio: 'pipe',
        maxBuffer: 2 ** 28,
        env: {
          ...process.env,
          WRANGLER_SEND_METRICS: 'false',
          WRANGLER_LOG_PATH: path.join(folder, 'logs'),
        },
      },
    );
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
    for (const signal of SIGNALS) process.off(signal, wait);
  }
}

function reportReconciliation(plan: Plan, read: ReadRows, database: string) {
  const results = reconcile(plan, read);
  console.log(reconciliationReport(plan, results, database));
  if (!results.every(({ matches }) => matches)) process.exitCode = 1;
}

function write(file: string, database: string) {
  // Wrangler has a sign-in of its own, and another account may have a database of this name
  if (!process.env.CLOUDFLARE_ACCOUNT_ID)
    throw new Refusal('Set CLOUDFLARE_ACCOUNT_ID, or run scripts/migrate-sheets.sh, which does.');
  const plan = planOf(file);
  const id = databaseNamed(database);
  const read = readerOf(id);
  if (!isEmpty(read)) throw new Refusal(`${database} is not empty. Nothing was written.`);
  onCloudflare(() => runCf(['d1', 'migrations', 'apply', id]));
  if (!importFile(database, plan)) {
    throw new Refusal(
      isEmpty(read)
        ? `The import failed, and ${database} is still empty. Check that Wrangler is signed in to the same account, then try again.`
        : `The import did not report success, but ${database} has rows now. Reconcile it before anything else.`,
    );
  }
  reportReconciliation(plan, read, database);
}

runCommand(() => {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { database: { type: 'string' } } });
  } catch {
    throw new Refusal(USAGE);
  }
  const [command, file = ''] = parsed.positionals;
  const { database } = parsed.values;
  if (command === 'check') console.log(planReport(planOf(file)));
  else if (command === 'status')
    console.log(isEmpty(readerOf(databaseNamed(database))) ? 'empty' : 'not empty');
  else if (command === 'write' && database) write(file, database);
  else if (command === 'reconcile' && database)
    reportReconciliation(planOf(file), readerOf(databaseNamed(database)), database);
  else throw new Refusal(USAGE);
});
