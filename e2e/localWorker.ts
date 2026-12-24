import type { DashboardSummary, SummaryPeriod } from '../src/shared/dashboardSummaries';
import type { OpenDataTable } from '../src/shared/openData';
import type { RuleAgeGroup } from '../src/shared/vaccineRules';
import { seedRecords } from '../scripts/syntheticRecords';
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

/** Writes the Dashboard Summary of a whole Fiscal Year, or of one quarter, in place of the one before. */
export function seedDashboardSummary(
  ageGroup: RuleAgeGroup,
  fiscalYear: number,
  summary: DashboardSummary,
  period: SummaryPeriod = 'all',
) {
  writeToLocalD1([
    {
      sql: `INSERT OR REPLACE INTO dashboard_summaries
              (age_group, fiscal_year, period, summary, computed_at) VALUES (?, ?, ?, ?, ?)`,
      params: [
        ageGroup,
        String(fiscalYear),
        period,
        JSON.stringify(summary),
        '2026-10-30T16:00:00.000Z',
      ],
    },
  ]);
}

/** Writes one record of aggregate HDC OpenData, as the daily sync does. */
export function seedOpenData(
  table: OpenDataTable,
  fiscalYear: number,
  record: { hospcode: string; areacode: string; [column: string]: unknown },
) {
  writeToLocalD1([
    {
      sql: `INSERT INTO opendata_cache (table_name, fiscal_year, hospcode, areacode, raw_json)
            VALUES (?, ?, ?, ?, ?)`,
      params: [table, String(fiscalYear), record.hospcode, record.areacode, JSON.stringify(record)],
    },
  ]);
}

/**
 * Writes what D1 holds while an OpenData sync runs, or once it is over. A test never starts one: the Worker would
 * ask the real MOPH.
 */
export function seedOpenDataSync(sync: { running: true } | { finishedAt: string }) {
  writeToLocalD1(
    'running' in sync
      ? [
          {
            sql: "INSERT OR REPLACE INTO opendata_sync (id, sync_id, expires_at) VALUES (1, 'e2e', ?)",
            params: [new Date(Date.now() + 10 * 60 * 1000).toISOString()],
          },
        ]
      : [
          {
            sql: `INSERT INTO audit_logs (log_id, user_id, email, action, details, timestamp)
                  VALUES (?, 'SYSTEM', 'Cron', 'sync_opendata', ?, ?)`,
            params: [
              `e2e-sync-${sync.finishedAt}`,
              JSON.stringify({
                status: 'partial_success',
                success: 9,
                failed: 1,
                fresh: 90,
                source: 'trigger',
                failed_details: [],
              }),
              sync.finishedAt,
            ],
          },
          { sql: 'DELETE FROM opendata_sync', params: [] },
        ],
  );
}

/** Writes the synthetic children of an Age Group (scripts/syntheticRecords.ts). */
export function seedEpiRecords(ageGroup: RuleAgeGroup, fiscalYear: number, importedAt?: string) {
  writeToLocalD1(seedRecords(ageGroup, fiscalYear, importedAt));
}

/** Gives a Fiscal Year the default Vaccine Rules, the way an admin does. */
export async function seedDefaultVaccineRules(baseURL: string, fiscalYear: number) {
  const id = seedSession({
    id: 'e2e-rule-seeder',
    google_id: 'e2e-rule-seeder',
    email: 'e2e-rule-seeder@example.test',
    name: 'ผู้ดูแล จำลอง',
    hoscode: '00588',
    role: 'admin',
    status: 'approved',
  });
  const response = await fetch(`${baseURL}/api/vaccine-rules/${fiscalYear}/defaults`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `__Host-epi_session=${id}`,
      Origin: baseURL,
    },
    body: JSON.stringify({ replace: true }),
  });
  if (!response.ok) throw new Error(`The default Vaccine Rules were refused: ${response.status}`);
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
