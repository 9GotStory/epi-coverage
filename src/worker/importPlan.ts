import {
  type ImportMode,
  type ImportPreflight,
  RISK_CONFIRMATIONS,
  type TypedConfirmations,
} from '@shared/imports';
import type { StoredEpiRecord } from '@shared/epiRecords';
import { HdcFileError, recordIdentityKey } from '@shared/import/parseHdcFile';
import { cohortBirthRange } from '@shared/vaccine/cohortBirthRange';
import { AGE_OF } from '@shared/vaccine/hdcSourceFields';
import type { Scope } from './address';

/** Decides what a file would change, without D1 or HTTP. Rows and identities are individual-level data. */

/** The columns of a stored record that say who it is about and whether it counts. */
export interface StoredIdentity {
  hoscode: string;
  pid: string;
  cid: string;
  sex: string;
  birth: string;
  check_vhid: string;
  is_active: number;
}

/** A row of the file, ready for `epi_records`: every value is text. */
export interface ImportRow {
  hoscode: string;
  pid: string;
  cid: string;
  sex: string;
  birth: string;
  check_vhid: string;
  /** The columns that the file has beside these; `''` where the cell is empty. */
  fields: Record<string, string>;
}

const text = (value: unknown) => String(value ?? '');

export function toImportRow(row: Record<string, unknown>): ImportRow {
  const { hoscode, pid, cid, sex, birth, check_vhid, ...rest } = row;
  return {
    hoscode: text(hoscode),
    pid: text(pid),
    cid: text(cid),
    sex: text(sex),
    birth: text(birth),
    check_vhid: text(check_vhid),
    fields: Object.fromEntries(Object.entries(rest).map(([field, value]) => [field, text(value)])),
  };
}

/** The share of Active Records that a Full-File Sync may deactivate before a number has to be typed. */
const SHRINK_THRESHOLD = 0.2;

/** The Fiscal Year whose Cohort Birth Range for the same Age Group holds this birth. */
function cohortFiscalYear(birth: string, { age_group }: Scope) {
  const startsNext = Number(birth.slice(5, 7)) >= 10 ? 1 : 0;
  return Number(birth.slice(0, 4)) + 543 + AGE_OF[age_group] + startsNext;
}

const isUnmasked = (cid: string) => /^\d{13}$/.test(cid);

const noChanges = () => ({
  active_before: 0,
  matched: 0,
  new_records: 0,
  would_deactivate: 0,
  outside_cohort: 0,
});

export type ImportPlan = Omit<ImportPreflight, 'fingerprint' | 'progress'>;

/**
 * Compares a file with the stored records of its Facilities. Only a Full-File Sync deactivates: those who
 * are active and not in the file. Refuses a file that would give a stored person the CID of someone else.
 */
export function planImport(
  scope: Scope,
  mode: ImportMode,
  rows: ImportRow[],
  stored: StoredIdentity[],
): ImportPlan {
  const hoscodes = [...new Set(rows.map((row) => row.hoscode))].sort();
  const facilities = new Map(hoscodes.map((hoscode) => [hoscode, { hoscode, ...noChanges() }]));
  const known = new Map(stored.map((record) => [recordIdentityKey(record), record]));
  for (const { hoscode, is_active } of stored) {
    if (is_active) facilities.get(hoscode)!.active_before++;
  }

  const range = cohortBirthRange(scope.fiscal_year, AGE_OF[scope.age_group]);
  const outsideYears = new Set<number>();
  const currentMatches = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    const facility = facilities.get(row.hoscode)!;
    const match = known.get(recordIdentityKey(row));
    if (match && isUnmasked(match.cid) && isUnmasked(row.cid) && match.cid !== row.cid) {
      throw new HdcFileError(
        `แถว ${index + 2}: PID ตรงกับบุคคลที่มีอยู่แล้วแต่ CID ต่างกัน โปรดตรวจสอบก่อนนำเข้า`,
      );
    }
    if (match) facility.matched++;
    else facility.new_records++;
    // Importing a deactivated record makes it active again, so it is no sign that the file is the right one
    if (match?.is_active) {
      currentMatches.set(row.hoscode, (currentMatches.get(row.hoscode) ?? 0) + 1);
    }
    if (row.birth < range.start || row.birth > range.end) {
      facility.outside_cohort++;
      outsideYears.add(cohortFiscalYear(row.birth, scope));
    }
  }

  const isSync = mode === 'sync';
  const perFacility = [...facilities.values()];
  if (isSync) {
    for (const facility of perFacility) {
      facility.would_deactivate =
        facility.active_before - (currentMatches.get(facility.hoscode) ?? 0);
    }
  }
  const total = noChanges();
  for (const facility of perFacility) {
    for (const name of Object.keys(total) as (keyof typeof total)[]) total[name] += facility[name];
  }
  const zeroMatch = perFacility
    .filter(({ hoscode, active_before }) => active_before > 0 && !currentMatches.has(hoscode))
    .map(({ hoscode }) => hoscode);
  const matchingCurrent = [...currentMatches.values()].reduce((sum, count) => sum + count, 0);
  const shrinks =
    total.active_before > 0 && total.would_deactivate / total.active_before > SHRINK_THRESHOLD;
  // One number for each risk, so that no warning can hide another (Issue #136)
  const required = {
    ...((zeroMatch.length > 0 || shrinks) && {
      existing_children: isSync ? total.would_deactivate : rows.length - matchingCurrent,
    }),
    ...(total.outside_cohort > 0 && { outside_cohort: total.outside_cohort }),
  };

  return {
    ...scope,
    mode,
    ...total,
    facilities: perFacility,
    risk: {
      zero_match_hoscodes: zeroMatch,
      shrink_over_threshold: shrinks,
      outside_cohort_birth_range: total.outside_cohort > 0,
    },
    shrink_threshold: SHRINK_THRESHOLD,
    cohort_birth_range: range,
    outside_cohort_fiscal_year: outsideYears.size === 1 ? [...outsideYears][0]! : null,
    required_confirmations: Object.keys(required).length > 0 ? required : null,
  };
}

/**
 * The Active Records that the Import leaves in its scope, in stored order: what `writeRows` and
 * `deactivateAbsent` (imports.ts) do to the records, for the Dashboard Summaries that are written with them.
 * `stored` has every Active Record of the scope and every record of the Facilities in the file.
 */
export function recordsAfter(
  { mode, facilities }: Pick<ImportPlan, 'mode' | 'facilities'>,
  rows: ImportRow[],
  stored: (StoredEpiRecord & Pick<StoredIdentity, 'is_active'>)[],
): StoredEpiRecord[] {
  const added = new Map(rows.map((row) => [recordIdentityKey(row), row]));
  const synced = new Set(mode === 'sync' ? facilities.map(({ hoscode }) => hoscode) : []);
  const kept = stored.flatMap((record) => {
    const key = recordIdentityKey(record);
    const row = added.get(key);
    if (!row) return record.is_active && !synced.has(record.hoscode) ? [record] : [];
    added.delete(key);
    return [{ ...record, ...row, fields: { ...record.fields, ...row.fields } }];
  });
  return [...kept, ...added.values()];
}

/** Whether the administrator typed every number that the plan asks for. */
export const isConfirmed = (
  { required_confirmations: required }: ImportPlan,
  typed: TypedConfirmations,
) =>
  RISK_CONFIRMATIONS.every(
    (name) => required?.[name] === undefined || typed[name]?.trim() === String(required[name]),
  );

/** What the Audit Log says about a Batch: counts and Facility Codes, never a person. */
export function describeImport(batchId: string, plan: ImportPlan) {
  const { risk, cohort_birth_range: range, required_confirmations: required } = plan;
  const typed = RISK_CONFIRMATIONS.filter((name) => required?.[name] !== undefined).map(
    (name) => `${name.replace('_', ' ')} ${required![name]}`,
  );
  const births = plan.outside_cohort_fiscal_year
    ? ` (births match FY ${plan.outside_cohort_fiscal_year})`
    : '';
  return (
    `Batch ${batchId}: ${plan.would_deactivate} deactivated (${plan.mode}). ` +
    `${plan.age_group} FY ${plan.fiscal_year}: ${plan.new_records} inserted, ${plan.matched} updated; ` +
    `preflight: matched ${plan.matched}, new ${plan.new_records}, ` +
    `would deactivate ${plan.would_deactivate} of ${plan.active_before} active; ` +
    `zero-match facilities [${risk.zero_match_hoscodes.join(', ')}], ` +
    `shrink over threshold ${risk.shrink_over_threshold}; ` +
    `outside cohort birth range ${range.start}..${range.end}: ${plan.outside_cohort}${births}; ` +
    `${typed.length > 0 ? `typed ${typed.join(', ')}` : 'confirmation not required'}; ` +
    `facilities [${plan.facilities.map(({ hoscode }) => hoscode).join(', ')}]`
  );
}
