import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

/**
 * Writes synthetic Users and Sessions straight to D1, for the developer command (scripts/session.ts) and
 * the end-to-end tests (e2e/localWorker.ts). The app itself has no entry point made for either.
 */

/** The dummy id in cloudflare.config.ts. */
export const LOCAL_D1_ID = '00000000-0000-4000-8000-000000000000';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

/** A remote database has to be named as one: `cf` reaches for Cloudflare whenever `--local` is missing. */
export type D1Target = { local: true; persistTo?: string } | { remoteId: string };

export type Statement = { sql: string; params: string[] };

export interface SyntheticAccount {
  id: string;
  google_id: string;
  email: string;
  name: string;
  hoscode: string;
  role: string;
  status: string;
}

export function runCf(args: string[]) {
  const cf = process.env.CF_BIN ?? path.join(REPO_ROOT, 'node_modules/.bin/cf'); // tests set CF_BIN
  return execFileSync(cf, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: 2 ** 28, // the data migration reads whole tables
  });
}

export function runSql(target: D1Target, args: string[]) {
  if ('remoteId' in target) return runCf(['d1', 'raw', target.remoteId, ...args]);
  const persist = target.persistTo ? ['--persist-to', target.persistTo] : [];
  return runCf(['d1', 'raw', LOCAL_D1_ID, '--local', ...persist, ...args]);
}

/**
 * Several processes may write to one local database, so SQLite may answer that another one is writing.
 * The batch is one transaction, so that attempt wrote nothing and is repeated. Nothing else is.
 */
export function writeToD1(target: D1Target, batch: Statement[], attemptsLeft = 5) {
  try {
    runSql(target, ['--batch', JSON.stringify(batch)]);
  } catch (error) {
    if (attemptsLeft <= 1 || !String(error).includes('SQLITE_BUSY')) throw error;
    writeToD1(target, batch, attemptsLeft - 1);
  }
}

/** A new id for a cookie, and the only thing D1 may hold of it. */
export function newCookieId() {
  const id = randomBytes(32).toString('base64url');
  return { id, idHash: createHash('sha256').update(id).digest('hex') };
}

/** Writes the User, or resets the one with this id, and a Session of 1 hour. */
export function writeSession(target: D1Target, user: SyntheticAccount) {
  const { id, idHash } = newCookieId();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 60 * 60 * 1000);
  writeToD1(target, [
    {
      sql: `INSERT INTO users (id, google_id, email, name, hoscode, role, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET
              google_id = excluded.google_id, email = excluded.email, name = excluded.name,
              hoscode = excluded.hoscode, role = excluded.role, status = excluded.status`,
      params: [
        user.id,
        user.google_id,
        user.email,
        user.name,
        user.hoscode,
        user.role,
        user.status,
        createdAt.toISOString(),
      ],
    },
    {
      sql: 'INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      params: [idHash, user.id, createdAt.toISOString(), expiresAt.toISOString()],
    },
  ]);
  return { id, expiresAt };
}
