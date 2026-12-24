// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_D1_ID } from './syntheticSession';

const COMMAND = path.join(import.meta.dirname, 'session.ts');
const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const REAL_CF = path.join(REPO_ROOT, 'node_modules/.bin/cf');

// Synthetic values. None of them belongs to a real account.
const ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
const STAGING_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_ID = '44444444-4444-4444-8444-444444444444';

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

let root: string;
let state: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'epi-session-test-'));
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

function session(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [COMMAND, ...args], {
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

function calls() {
  const file = path.join(state, 'calls');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/** Opens the file in which `cf --local` keeps a database: much faster than one `cf` per statement. */
function inDatabase<Answer>(database: string, use: (db: DatabaseSync) => Answer): Answer {
  const [file] = fs.globSync(path.join(state, database, '**/miniflare-D1DatabaseObject/*.sqlite'), {
    exclude: (name) => name.endsWith('metadata.sqlite'),
  });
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

/** A User who signed in with Google, and their Session, which has ended. */
function givenRealUser(database: string) {
  inDatabase(database, (db) =>
    db.exec(`
      INSERT INTO users (id, google_id, email, name, hoscode, role, status, created_at)
        VALUES ('U-1', 'sub-1', 'staff@example.test', 'S', '06422', 'admin', 'pending', '2026-01-01');
      INSERT INTO sessions VALUES ('hash-1', 'U-1', '2026-01-01', '2026-01-02');
    `),
  );
}

const cookieIn = (output: string) =>
  /Name +__Host-epi_session\n +Value +([\w-]{43})\n/.exec(output)?.[1] ?? '';

// Each run starts several processes, which is slow on a busy CI runner.
describe('developer Session command', { timeout: 60_000 }, () => {
  it('signs a synthetic User in to the local database for 1 hour', () => {
    const { status, output } = session(['--role', 'admin', '--facility', '00588']);

    expect(status, output).toBe(0);
    expect(rows('local', 'SELECT email, hoscode, role, status FROM users')).toEqual([
      ['synthetic-admin-00588@example.test', '00588', 'admin', 'approved'],
    ]);
    const id = cookieIn(output);
    expect(id).toHaveLength(43);
    expect(
      rows(
        'local',
        `SELECT id_hash, email, unixepoch(expires_at) - unixepoch(sessions.created_at)
         FROM sessions JOIN users ON users.id = user_id`,
      ),
    ).toEqual([
      [createHash('sha256').update(id).digest('hex'), 'synthetic-admin-00588@example.test', 3600],
    ]);
    expect(output.split(id)).toHaveLength(2); // shown once
    expect(calls()).not.toContain(id);
  });

  it('resets its own User on the next run and touches no other User or Session', () => {
    givenRealUser('local');
    const usersAndSessions = () => [
      rows('local', "SELECT * FROM users WHERE id = 'U-1'"),
      rows('local', "SELECT * FROM sessions WHERE user_id = 'U-1'"),
    ];
    const before = usersAndSessions();

    session(['--role', 'user']);
    inDatabase('local', (db) =>
      db.exec("UPDATE users SET role = 'admin', status = 'rejected' WHERE id <> 'U-1'"),
    );
    const { status, output } = session(['--role', 'user']);

    expect(status, output).toBe(0);
    expect(rows('local', "SELECT role, status, hoscode FROM users WHERE id <> 'U-1'")).toEqual([
      ['user', 'approved', '06422'],
    ]);
    expect(rows('local', "SELECT count(*) FROM sessions WHERE user_id <> 'U-1'")).toEqual([[2]]);
    expect(usersAndSessions()).toEqual(before);
  });

  it('signs in to staging only when asked, and shows no id of Cloudflare', () => {
    givenRealUser('staging');

    const { status, output } = session(['--role', 'superadmin', '--staging']);

    expect(status, output).toBe(0);
    expect(cookieIn(output)).toHaveLength(43);
    expect(output).not.toContain(STAGING_ID);
    expect(rows('staging', 'SELECT email, role FROM users ORDER BY rowid')).toEqual([
      ['staff@example.test', 'admin'],
      ['synthetic-superadmin-06422@example.test', 'superadmin'],
    ]);
    expect(rows('local', 'SELECT * FROM users')).toEqual([]);
  });

  it('touches no remote database unless its name is exactly epi-coverage-staging', () => {
    const { status, output } = session(['--role', 'admin', '--staging'], {
      FAKE_DATABASES: JSON.stringify([
        { uuid: OTHER_ID, name: 'epi-coverage-production' },
        { uuid: OTHER_ID, name: 'epi-coverage-staging-copy' },
      ]),
    });

    expect(status).toBe(1);
    expect(output).toContain('epi-coverage-staging');
    expect(output).not.toContain(OTHER_ID);
    expect(calls()).not.toContain('d1 raw');
  });

  it('refuses a staging database without Users', () => {
    const { status, output } = session(['--role', 'admin', '--staging']);

    expect(status).toBe(1);
    expect(output).toContain('FIRST_SUPERADMIN_EMAIL');
    expect(cookieIn(output)).toBe('');
    expect(rows('staging', 'SELECT * FROM users')).toEqual([]);
  });

  it.each([
    ['finding the database', 'd1 list'],
    ['counting its Users', 'SELECT count'],
    ['writing the Session', '--batch'],
  ])('shows no id when Cloudflare fails at %s', (_, call) => {
    givenRealUser('staging');

    const { status, output } = session(['--role', 'admin', '--staging'], { FAKE_OUTAGE: call });

    expect(status).toBe(1);
    expect(output).toContain('cf auth whoami');
    expect(output).not.toContain(ACCOUNT_ID);
    expect(output).not.toContain(STAGING_ID);
  });

  it('says how to bring a local database up to date', () => {
    fs.rmSync(path.join(state, 'local'), { recursive: true });

    const { status, output } = session(['--role', 'admin']);

    expect(status).toBe(1);
    expect(output).toContain('pnpm db:migrate:local');
    expect(cookieIn(output)).toBe('');
  });

  it.each([
    ['no Role', []],
    ['a Role that does not exist', ['--role', 'owner']],
    ['a Facility Code that lost its leading zero', ['--role', 'user', '--facility', '6422']],
    ['production', ['--role', 'user', '--production']],
    ['another environment', ['--role', 'user', '--staging', 'production']],
  ])('refuses %s before calling anything', (_, args) => {
    const { status, output } = session(args);

    expect(status).toBe(1);
    expect(output).toContain('Usage: pnpm session --role <user|admin|superadmin>');
    expect(calls()).toBe('');
  });
});
