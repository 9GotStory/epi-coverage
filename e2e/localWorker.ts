import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

/** The local Worker under test and its own local D1, apart from the developer's (Issue #239). */
export const E2E_STATE_DIR = '.cloudflare/e2e-state';
/** The dummy id in cloudflare.config.ts. */
export const LOCAL_D1_ID = '00000000-0000-4000-8000-000000000000';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

export interface SyntheticAccount {
  id: string;
  google_id: string;
  email: string;
  name: string;
  hoscode: string;
  role: string;
  status: string;
}

/**
 * Specs run in parallel and each writes from its own process, so SQLite may answer that another one is
 * writing. The batch is one transaction, so that attempt wrote nothing and is repeated. Nothing else is.
 */
function writeToLocalD1(batch: { sql: string; params: unknown[] }[], attemptsLeft = 5) {
  try {
    execFileSync(
      path.join(REPO_ROOT, 'node_modules/.bin/cf'),
      // prettier-ignore
      ['d1', 'raw', LOCAL_D1_ID, '--local', '--persist-to', E2E_STATE_DIR, '--batch', JSON.stringify(batch)],
      { cwd: REPO_ROOT, stdio: 'pipe' },
    );
  } catch (error) {
    if (attemptsLeft <= 1 || !String(error).includes('SQLITE_BUSY')) throw error;
    writeToLocalD1(batch, attemptsLeft - 1);
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const facilityRow = (facility: { hoscode: string; hosname: string }) => ({
  sql: 'INSERT OR REPLACE INTO facilities (hoscode, hosname, is_active) VALUES (?, ?, 1)',
  params: [facility.hoscode, facility.hosname],
});

/** Writes a Facility in use. */
export function seedFacility(facility: { hoscode: string; hosname: string }) {
  writeToLocalD1([facilityRow(facility)]);
}

/** Writes a general Coverage Goal: for every Fiscal Year, view and vaccine without one of its own. */
export function seedCoverageGoal({ quarter, percent }: { quarter: number; percent: number }) {
  writeToLocalD1([
    {
      sql: 'INSERT OR REPLACE INTO coverage_goals (quarter, percent) VALUES (?, ?)',
      params: [String(quarter), String(percent)], // `cf` accepts text only; D1 converts it
    },
  ]);
}

/** Writes one Vaccine Rule, its columns as text: `cf` accepts nothing else and D1 converts them. */
export function seedVaccineRule(rule: Record<string, string>) {
  const columns = Object.keys(rule);
  writeToLocalD1([
    {
      sql: `INSERT OR REPLACE INTO vaccine_rules (${columns.join(', ')})
            VALUES (${columns.map(() => '?').join(', ')})`,
      params: Object.values(rule),
    },
  ]);
}

/**
 * Writes a Facility and what the Worker holds after a new Google account signed in, and returns the id
 * for the cookie: a test cannot sign in with Google (Issue #240).
 */
export function seedRegistration(facility: { hoscode: string; hosname: string }): string {
  const id = randomBytes(32).toString('base64url');
  writeToLocalD1([
    facilityRow(facility),
    {
      sql: `INSERT INTO registrations (google_id, id_hash, email, name, expires_at)
            VALUES (?, ?, 'e2e-new@example.test', 'ผู้ลงทะเบียน จำลอง', ?)`,
      params: [`e2e-new-${id}`, sha256(id), new Date(Date.now() + 10 * 60 * 1000).toISOString()],
    },
  ]);
  return id;
}

/**
 * Writes the User and a Session straight to the local D1 and returns the Session id for the cookie.
 * This is how a test signs in: the app has no entry point made for tests.
 */
export function seedSession(user: SyntheticAccount): string {
  const sessionId = randomBytes(32).toString('base64url');
  const now = Date.now();
  writeToLocalD1([
    {
      sql: `INSERT OR REPLACE INTO users (id, google_id, email, name, hoscode, role, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        user.id,
        user.google_id,
        user.email,
        user.name,
        user.hoscode,
        user.role,
        user.status,
        new Date(now).toISOString(),
      ],
    },
    {
      sql: 'INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      params: [
        sha256(sessionId),
        user.id,
        new Date(now).toISOString(),
        new Date(now + 60 * 60 * 1000).toISOString(),
      ],
    },
  ]);
  return sessionId;
}
