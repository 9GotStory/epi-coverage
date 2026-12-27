import { apiErrorSchema } from '@shared/apiError';
import { auditLogAnswerSchema, type AuditEvent } from '@shared/auditLog';
import { sessionAnswerSchema, type SessionUser } from '@shared/auth';
import { backupStatusSchema, type BackupStatus } from '@shared/backupStatus';
import { coverageGoalsAnswerSchema, type CoverageGoal } from '@shared/coverageGoals';
import {
  dashboardSummariesAnswerSchema,
  summaryRegenerationSchema,
  summaryYearsAnswerSchema,
  type SummaryRegeneration,
} from '@shared/dashboardSummaries';
import { epiRecordsAnswerSchema, toEpiRecord } from '@shared/epiRecords';
import {
  facilitiesAnswerSchema,
  type Facility,
  type FacilityEntry,
  type FacilitySwitch,
} from '@shared/facilities';
import { fiscalYearsAnswerSchema } from '@shared/fiscalYears';
import {
  importBatchSchema,
  importPreflightSchema,
  importUndoPreviewSchema,
  importUndoSchema,
  type ImportBatch,
  type ImportMode,
  type ImportPreflight,
  type ImportUndo,
  type ImportUndoPreview,
  type TypedConfirmations,
} from '@shared/imports';
import {
  openDataAnswerSchema,
  openDataSyncAnswerSchema,
  openDataSyncStartedSchema,
  type OpenDataSyncAnswer,
  type OpenDataTable,
} from '@shared/openData';
import {
  registrationAnswerSchema,
  type RegistrationAnswer,
  type RegistrationRequest,
} from '@shared/registration';
import { usersAnswerSchema, type UserAccount, type UserChange } from '@shared/users';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import type { EpiRecord } from '@shared/vaccine/types';
import {
  ruleSuggestionsAnswerSchema,
  vaccineRulesAnswerSchema,
  type CloneRules,
  type RuleAgeGroup,
  type RuleSuggestion,
  type SeedRules,
  type StoredVaccineRule,
  type SuggestRules,
} from '@shared/vaccineRules';
import type { z } from 'zod';
import type { DashboardSummaryRow, EpiTargetTable } from '../types/dashboardSummary';

/** The only module that talks to a backend. */

export const LOST_RESPONSE_MESSAGE =
  'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ — คำขออาจทำงานสำเร็จแล้ว โปรดตรวจสอบก่อนทำซ้ำ';

/**
 * A Lost Response (CONTEXT.md §50): the server may have received and run the request, but its answer
 * never arrived. The User stays signed in; the outcome is unknown, so the caller must check it before
 * repeating the request.
 */
export class LostResponseError extends Error {
  constructor(message = LOST_RESPONSE_MESSAGE) {
    super(message);
    this.name = 'LostResponseError';
  }
}

/**
 * Issue #217: the server answered, and its answer is an error. The request was refused, so its outcome is known.
 * Any other failure means no answer from the server arrived.
 */
export class ServerAnswerError extends Error {
  /** Which refusal it is; only the Worker says. */
  readonly code: string | undefined;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ServerAnswerError';
    this.code = code;
  }
}

async function sendRequest(url: string, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch {
    throw new LostResponseError();
  }
}

/** Sends one request to the Worker and returns its JSON body, or `undefined` for a 204. */
async function callWorker(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
): Promise<unknown> {
  const response = await sendRequest(path, {
    method,
    ...(body instanceof FormData
      ? { body } // the browser adds the Content-Type, with the boundary of the form
      : body && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
  if (response.status === 204) return undefined;

  // The Worker always answers JSON of a known shape, so anything else is not its answer
  const answer: unknown = await response.json().catch(() => {
    throw new LostResponseError();
  });
  if (response.ok) return answer;

  const refusal = apiErrorSchema.safeParse(answer);
  if (!refusal.success) throw new LostResponseError();
  // Issue #239: the one status that means a Session End; AuthContext listens
  if (response.status === 401) window.dispatchEvent(new Event('auth:unauthorized'));
  throw new ServerAnswerError(refusal.data.error.message, refusal.data.error.code);
}

/** An answer of another shape is not the Worker's. */
function checkAnswer<Schema extends z.ZodType>(schema: Schema, body: unknown): z.output<Schema> {
  const answer = schema.safeParse(body);
  if (!answer.success) throw new LostResponseError();
  return answer.data;
}

/** Reads one resource. */
const readWorker = async <Schema extends z.ZodType>(path: string, schema: Schema) =>
  checkAnswer(schema, await callWorker('GET', path));

/** The signed-in User, or `null` when this browser holds no Session. */
export async function fetchSession(): Promise<SessionUser | null> {
  return (await readWorker('/api/session', sessionAnswerSchema)).user;
}

export async function signOut(): Promise<void> {
  await callWorker('DELETE', '/api/session');
}

/** What a new person can register into, or `null` when nobody has just signed in with Google. */
export async function fetchRegistration(): Promise<RegistrationAnswer['registration']> {
  return (await readWorker('/api/registration', registrationAnswerSchema)).registration;
}

export async function register(hoscode: string): Promise<void> {
  const request: RegistrationRequest = { hoscode };
  await callWorker('POST', '/api/registration', request);
}

/** Every User, for administrators. */
export async function fetchUsers(): Promise<UserAccount[]> {
  return (await readWorker('/api/users', usersAnswerSchema)).users;
}

export async function changeUser(id: string, change: UserChange): Promise<void> {
  await callWorker('PATCH', `/api/users/${encodeURIComponent(id)}`, change);
}

/** Newest first. */
export async function fetchAuditLog(): Promise<AuditEvent[]> {
  return (await readWorker('/api/audit-log', auditLogAnswerSchema)).events;
}

/** Every Facility, in use or not. */
export async function fetchFacilities(): Promise<Facility[]> {
  return (await readWorker('/api/facilities', facilitiesAnswerSchema)).facilities;
}

/** Adds the Facility, or renames it and puts it in use when its code exists. */
export async function saveFacility(hoscode: string, hosname: string): Promise<void> {
  const entry: FacilityEntry = { hosname };
  await callWorker('PUT', `/api/facilities/${encodeURIComponent(hoscode)}`, entry);
}

/** Puts a Facility in use or out of use. */
export async function switchFacility(hoscode: string, isActive: boolean): Promise<void> {
  const change: FacilitySwitch = { is_active: isActive };
  await callWorker('PATCH', `/api/facilities/${encodeURIComponent(hoscode)}`, change);
}

/**
 * The Active Records of a Fiscal Year and Age Group, and their As-of Date. The server alone decides which
 * Facilities the User may see; `hoscode` narrows that down where the User may choose.
 */
export async function fetchEpiRecords(
  fiscalYear: number,
  ageGroup: RuleAgeGroup,
  hoscode: string,
): Promise<{ records: EpiRecord[]; asOfDate: string | null }> {
  const path = `/api/epi-records/${fiscalYear}/${ageGroup}?hoscode=${encodeURIComponent(hoscode)}`;
  const answer = await readWorker(path, epiRecordsAnswerSchema);
  return {
    records: answer.records.map((record) => toEpiRecord(record, ageGroup)),
    asOfDate: answer.as_of,
  };
}

function formWith(file: File, fields: Record<string, string | undefined> = {}) {
  const form = new FormData();
  form.set('file', file);
  for (const [name, value] of Object.entries(fields))
    if (value !== undefined) form.set(name, value);
  return form;
}

/** How a file would change the records of a Fiscal Year and Age Group. Nothing is written. */
export async function preflightImport(
  fiscalYear: number,
  ageGroup: RuleAgeGroup,
  mode: ImportMode,
  file: File,
): Promise<ImportPreflight> {
  const path = `/api/imports/${fiscalYear}/${ageGroup}/preflight`;
  return checkAnswer(
    importPreflightSchema,
    await callWorker('POST', path, formWith(file, { mode })),
  );
}

/**
 * Imports the preflighted file, all or nothing. `reference` is a UUID made up for this Import: sent again
 * with the same file, it answers the original outcome and imports nothing.
 */
export async function confirmImport(
  fiscalYear: number,
  ageGroup: RuleAgeGroup,
  reference: string,
  { file, preflight, typed }: { file: File; preflight: ImportPreflight; typed: TypedConfirmations },
): Promise<ImportBatch> {
  const path = `/api/imports/${fiscalYear}/${ageGroup}/${reference}`;
  const { mode, fingerprint, progress } = preflight;
  const form = formWith(file, { mode, fingerprint, progress: String(progress), ...typed });
  return checkAnswer(importBatchSchema, await callWorker('PUT', path, form));
}

/** What an Import Undo of the latest Batch would change, or why there is none. Nothing is written. */
export async function previewImportUndo(
  fiscalYear: number,
  ageGroup: RuleAgeGroup,
): Promise<ImportUndoPreview> {
  return readWorker(`/api/imports/${fiscalYear}/${ageGroup}/undo`, importUndoPreviewSchema);
}

/** Undoes the Batch, all or nothing. It can be undone once, so sending this again changes nothing. */
export async function undoImport({
  fiscal_year,
  age_group,
  batch_id,
}: Pick<ImportBatch, 'fiscal_year' | 'age_group' | 'batch_id'>): Promise<ImportUndo> {
  const path = `/api/imports/${fiscal_year}/${age_group}/${encodeURIComponent(batch_id)}/undo`;
  return checkAnswer(importUndoSchema, await callWorker('POST', path));
}

/** The Fiscal Years to choose from, newest first; also for a visitor who is not signed in. */
export async function fetchFiscalYears(): Promise<number[]> {
  return (await readWorker('/api/fiscal-years', fiscalYearsAnswerSchema)).fiscal_years;
}

/** Every Coverage Goal; also for a visitor who is not signed in. */
export async function fetchCoverageGoals(): Promise<CoverageGoal[]> {
  return (await readWorker('/api/coverage-goals', coverageGoalsAnswerSchema)).goals;
}

const TABLE_OF: Record<RuleAgeGroup, EpiTargetTable> = {
  '1yr': 'Epi_1_Year',
  '2yr': 'Epi_2_Year',
  '3yr': 'Epi_3_Year',
  '5yr': 'Epi_5_Year',
};

/**
 * The Dashboard Summaries of these Fiscal Years, each for the whole year or for one quarter; also for a
 * visitor who is not signed in, who gets them without the Facility Breakdown (ADR-0014).
 */
export async function fetchDashboardSummaries(
  fiscalYears: number[],
  quarter: number | 'all' = 'all',
): Promise<DashboardSummaryRow[]> {
  const path = `/api/dashboard-summaries?fiscal_years=${fiscalYears.join(',')}&period=${quarter}`;
  const { summaries } = await readWorker(path, dashboardSummariesAnswerSchema);
  return summaries.map((row) => ({
    targetTable: TABLE_OF[row.age_group],
    fiscalYear: row.fiscal_year,
    summaryData: row.summary,
    updated_at: row.computed_at,
  }));
}

/** The Fiscal Years with a whole-year summary, oldest first; also for a visitor who is not signed in. */
export async function fetchDashboardSummaryYears(): Promise<Record<EpiTargetTable, number[]>> {
  const { years } = await readWorker('/api/dashboard-summaries/years', summaryYearsAnswerSchema);
  return {
    Epi_1_Year: years['1yr'],
    Epi_2_Year: years['2yr'],
    Epi_3_Year: years['3yr'],
    Epi_5_Year: years['5yr'],
  };
}

/**
 * Has the Worker compute every Dashboard Summary of a Fiscal Year again (CONTEXT.md §45), all or none. It
 * answers the Age Groups that have summaries now. Sending it again does no harm.
 */
export async function regenerateSummaries(fiscalYear: number): Promise<SummaryRegeneration> {
  const path = `/api/dashboard-summaries/${fiscalYear}/regenerate`;
  return checkAnswer(summaryRegenerationSchema, await callWorker('POST', path));
}

/** The Vaccine Rules of a Fiscal Year and Age Group; also for a visitor who is not signed in. */
export async function fetchVaccineRules(
  fiscalYear: number,
  ageGroup: string,
): Promise<StoredVaccineRule[]> {
  const path = `/api/vaccine-rules/${fiscalYear}/${encodeURIComponent(ageGroup)}`;
  return (await readWorker(path, vaccineRulesAnswerSchema)).rules;
}

/** Writes the default rules. `replace` first deletes every rule the Fiscal Year has. */
export async function seedVaccineRules(fiscalYear: number, replace: boolean): Promise<void> {
  const request: SeedRules = { replace };
  await callWorker('POST', `/api/vaccine-rules/${fiscalYear}/defaults`, request);
}

/** Copies the rules of one Fiscal Year into another that has none. */
export async function cloneVaccineRules(from: number, to: number): Promise<void> {
  const request: CloneRules = { from };
  await callWorker('POST', `/api/vaccine-rules/${to}/clone`, request);
}

/**
 * Saves the rules of a Fiscal Year and Age Group as they will be, all or nothing. A stored rule that is
 * neither in `rules` nor in `deletedRuleIds` makes the server refuse the save.
 */
export async function saveVaccineRules(
  fiscalYear: number,
  ageGroup: string,
  rules: VaccineRule[],
  deletedRuleIds: string[],
): Promise<void> {
  const path = `/api/vaccine-rules/${fiscalYear}/${encodeURIComponent(ageGroup)}`;
  await callWorker('PUT', path, { rules, deleted_rule_ids: deletedRuleIds });
}

/**
 * Suggests a Target Age and Vaccine Date Checks for each of the given rules of one Age Group, in the same
 * order. They need not be stored, and nothing is stored.
 */
export async function suggestRuleSettings(rules: SuggestRules['rules']): Promise<RuleSuggestion[]> {
  const request: SuggestRules = { rules };
  const answer = await callWorker('POST', '/api/vaccine-rules/suggestions', request);
  return checkAnswer(ruleSuggestionsAnswerSchema, answer).suggestions;
}

/**
 * Aggregate HDC OpenData (CONTEXT.md §15) of the district, as MOPH sent it; also for a visitor who is not
 * signed in. It is empty while MOPH has nothing for the Fiscal Year or no sync has fetched it.
 */
export async function fetchOpenData(
  fiscalYear: number,
  table: OpenDataTable,
): Promise<Record<string, unknown>[]> {
  return (await readWorker(`/api/opendata/${fiscalYear}/${table}`, openDataAnswerSchema)).records;
}

/** Whether the weekly backup of the database works, for a superadmin. */
export async function fetchBackupStatus(): Promise<BackupStatus> {
  return readWorker('/api/backup-status', backupStatusSchema);
}

/** Whether an OpenData sync is running and how the latest one went, for a superadmin. */
export async function fetchOpenDataSync(): Promise<OpenDataSyncAnswer> {
  return readWorker('/api/opendata/sync', openDataSyncAnswerSchema);
}

/** Has the Worker sync OpenData with MOPH now. It goes on after the answer; `fetchOpenDataSync` tells how it went. */
export async function startOpenDataSync(): Promise<void> {
  checkAnswer(openDataSyncStartedSchema, await callWorker('POST', '/api/opendata/sync'));
}
