import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { LOCAL_D1_ID } from './syntheticSession';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const REAL_CF = path.join(REPO_ROOT, 'node_modules/.bin/cf');

// Synthetic values. None of them belongs to a real account.
export const ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
export const STAGING_ID = '33333333-3333-4333-8333-333333333333';
export const OTHER_ID = '44444444-4444-4444-8444-444444444444';
export const PRODUCTION_ID = '55555555-5555-4555-8555-555555555555';

// Stands in for `cf`. It records every command line and never contacts Cloudflare: the local database and the
// "remote" ones are all local.
const FAKE_CF = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_STATE/calls"
on() { exec '${REAL_CF}' d1 raw ${LOCAL_D1_ID} --local --persist-to "$FAKE_STATE/$1" "\${@:2}"; }
if [[ -n "$FAKE_OUTAGE" && "$*" == *"$FAKE_OUTAGE"* ]]; then
  echo 'Failed: /accounts/${ACCOUNT_ID}/d1/database/${STAGING_ID}' >&2; exit 1
fi
case "$*" in
  'd1 raw ${LOCAL_D1_ID} --local '*) on local "\${@:5}" ;;
  'd1 list'*) printf '%s' "$FAKE_DATABASES" ;;
  'd1 raw ${STAGING_ID} '*) on staging "\${@:4}" ;;
  'd1 raw ${PRODUCTION_ID} '*) on production "\${@:4}" ;;
  'd1 migrations apply ${PRODUCTION_ID}')
    exec '${REAL_CF}' d1 migrations apply ${LOCAL_D1_ID} --local --persist-to "$FAKE_STATE/production" ;;
  'auth whoami --json') echo '{"authenticated":true,"accounts":[{"id":"${ACCOUNT_ID}","name":"Synthetic"}]}' ;;
  *) echo "unexpected: cf $*" >&2; exit 64 ;;
esac
`;

/**
 * Runs a developer command, or a wizard, against local databases that stand in for the deployed ones. Call it
 * once in a test file: every test starts with all of them migrated and empty.
 */
export function developerCommand(file: string) {
  const command = path.join(import.meta.dirname, file);
  let root: string;
  let state: string;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'epi-developer-command-'));
    execFileSync(
      REAL_CF,
      // prettier-ignore
      ['d1', 'migrations', 'apply', LOCAL_D1_ID, '--local', '--persist-to', path.join(root, 'empty')],
      { cwd: REPO_ROOT, stdio: 'pipe' },
    );
  }, 60_000);

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    state = fs.mkdtempSync(path.join(root, 'state-'));
    fs.writeFileSync(path.join(state, 'cf'), FAKE_CF, { mode: 0o755 });
    for (const database of ['local', 'staging', 'production']) {
      fs.cpSync(path.join(root, 'empty'), path.join(state, database), { recursive: true });
    }
  });

  function run(args: string[], env: Record<string, string> = {}, answers: string[] = []) {
    const program = file.endsWith('.sh') ? 'bash' : process.execPath;
    const result = spawnSync(program, [command, ...args], {
      encoding: 'utf8',
      input: answers.map((answer) => `${answer}\n`).join(''),
      env: {
        PATH: process.env.PATH,
        HOME: state,
        CF_BIN: path.join(state, 'cf'),
        FAKE_STATE: state,
        FAKE_DATABASES: JSON.stringify([
          { uuid: STAGING_ID, name: 'epi-coverage-staging' },
          { uuid: PRODUCTION_ID, name: 'epi-coverage-production' },
        ]),
        ...env,
      },
    });
    return { status: result.status, output: result.stdout + result.stderr };
  }

  /** Takes the database file away, as if it had never been migrated. */
  const forget = (database: string) => fs.rmSync(path.join(state, database), { recursive: true });

  function calls() {
    const file = path.join(state, 'calls');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  }

  /** Opens the file in which `cf --local` keeps a database: much faster than one `cf` per statement. */
  function inDatabase<Answer>(database: string, use: (db: DatabaseSync) => Answer): Answer {
    const [file] = fs.globSync(
      path.join(state, database, '**/miniflare-D1DatabaseObject/*.sqlite'),
      {
        exclude: (name) => name.endsWith('metadata.sqlite'),
      },
    );
    const db = new DatabaseSync(file!);
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  const rows = (database: string, sql: string) =>
    inDatabase(database, (db) =>
      db
        .prepare(sql)
        .all()
        .map((row) => Object.values(row)),
    );

  /** A folder of the test, which is also the home folder of the command. */
  const home = () => state;

  return { run, calls, inDatabase, rows, forget, home };
}
