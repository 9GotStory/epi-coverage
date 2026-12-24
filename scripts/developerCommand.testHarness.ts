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

// Stands in for `cf`. It records every command line and never contacts Cloudflare: the local and the
// "remote" staging database are two local ones.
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
  *) echo "unexpected: cf $*" >&2; exit 64 ;;
esac
`;

/**
 * Runs a developer command against two local databases, one of which stands in for staging. Call it once
 * in a test file: every test starts with both of them migrated and empty.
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
    for (const database of ['local', 'staging']) {
      fs.cpSync(path.join(root, 'empty'), path.join(state, database), { recursive: true });
    }
  });

  function run(args: string[], env: Record<string, string> = {}) {
    const result = spawnSync(process.execPath, [command, ...args], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: state,
        CF_BIN: path.join(state, 'cf'),
        FAKE_STATE: state,
        FAKE_DATABASES: JSON.stringify([{ uuid: STAGING_ID, name: 'epi-coverage-staging' }]),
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

  return { run, calls, inDatabase, rows, forget };
}
