import type { ImportBatch, ImportPreflight } from '@shared/imports';

/** What the Worker answers about an Import. All data is synthetic. */

export const syntheticRow = {
  hoscode: '00001',
  hosname: 'หน่วยจำลอง',
  pid: '1',
  cid: '0000000000001',
  sex: '1',
  birth: '2024-11-15',
  check_vhid: '00000101',
  name: 'สมมติ',
  lname: 'ทดสอบ',
};

export const parsedFile = { rows: [syntheticRow], columns: Object.keys(syntheticRow) };

const facility = {
  hoscode: '00001',
  active_before: 5,
  matched: 2,
  new_records: 0,
  would_deactivate: 0,
  outside_cohort: 0,
};

/** A file that matches the current children of its one Facility. */
export const safePreflight: ImportPreflight = {
  fiscal_year: 2569,
  age_group: '1yr',
  mode: 'merge',
  fingerprint: 'synthetic-fingerprint',
  progress: 4,
  active_before: 5,
  matched: 2,
  new_records: 0,
  would_deactivate: 0,
  outside_cohort: 0,
  facilities: [facility],
  risk: {
    zero_match_hoscodes: [],
    shrink_over_threshold: false,
    outside_cohort_birth_range: false,
  },
  shrink_threshold: 0.2,
  cohort_birth_range: { start: '2024-10-01', end: '2025-09-30' },
  outside_cohort_fiscal_year: null,
  required_confirmations: null,
};

/** The same file in a Full-File Sync, which would deactivate the three children that it does not have. */
export const syncPreflight: ImportPreflight = {
  ...safePreflight,
  mode: 'sync',
  would_deactivate: 3,
  facilities: [{ ...facility, would_deactivate: 3 }],
  risk: { ...safePreflight.risk, shrink_over_threshold: true },
  required_confirmations: { existing_children: 3 },
};

/** A file that matches no current child, with two births of the year before. */
export const riskyPreflight: ImportPreflight = {
  ...safePreflight,
  matched: 0,
  new_records: 3,
  outside_cohort: 2,
  facilities: [{ ...facility, matched: 0, new_records: 3, outside_cohort: 2 }],
  risk: {
    zero_match_hoscodes: ['00001'],
    shrink_over_threshold: false,
    outside_cohort_birth_range: true,
  },
  outside_cohort_fiscal_year: 2568,
  required_confirmations: { existing_children: 3, outside_cohort: 2 },
};

export const writtenBatch: ImportBatch = {
  batch_id: '11111111-1111-4111-8111-111111111111',
  fiscal_year: 2569,
  age_group: '1yr',
  mode: 'merge',
  inserted: 3,
  updated: 2,
  deactivated: 0,
  hoscodes: ['00001'],
  imported_at: '2026-11-12T03:00:00.000Z',
  imported_by: 'admin@example.test',
};
