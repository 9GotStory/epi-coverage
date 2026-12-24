import {
  type D1Target,
  LOCAL_D1_ID,
  newCookieId,
  type Statement,
  type SyntheticAccount,
  writeSession,
  writeToD1,
} from '../scripts/syntheticSession';

export { LOCAL_D1_ID, type SyntheticAccount };

/** The local Worker under test and its own local D1, apart from the developer's (Issue #239). */
export const E2E_STATE_DIR = '.cloudflare/e2e-state';

const E2E_D1: D1Target = { local: true, persistTo: E2E_STATE_DIR };

const writeToLocalD1 = (batch: Statement[]) => writeToD1(E2E_D1, batch);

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
  const { id, idHash } = newCookieId();
  writeToLocalD1([
    facilityRow(facility),
    {
      sql: `INSERT INTO registrations (google_id, id_hash, email, name, expires_at)
            VALUES (?, ?, 'e2e-new@example.test', 'ผู้ลงทะเบียน จำลอง', ?)`,
      params: [`e2e-new-${id}`, idHash, new Date(Date.now() + 10 * 60 * 1000).toISOString()],
    },
  ]);
  return id;
}

/**
 * Writes the User and a Session straight to the local D1 and returns the Session id for the cookie.
 * This is how a test signs in: the app has no entry point made for tests.
 */
export function seedSession(user: SyntheticAccount): string {
  return writeSession(E2E_D1, user).id;
}
