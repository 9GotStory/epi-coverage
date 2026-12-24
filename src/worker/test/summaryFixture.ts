import type { StoredEpiRecord } from '@shared/epiRecords';
import type { RuleAgeGroup, SaveRules } from '@shared/vaccineRules';

/**
 * Synthetic children and Vaccine Rules of Fiscal Year 2569 that reach every way a child is counted.
 * `clientSummaries.json` is what the browser computed from them before Issue #252 moved the computation
 * to the Worker: it was written by `handleSyncAll` of commit 2f63b27 at `COMPUTED_AT`.
 */

/** 01:30 on 10 December in Thailand, still 9 December in UTC. The child born on 10 March turns 9 months. */
export const COMPUTED_AT = '2025-12-09T18:30:00.000Z';

/** The day this many days after the birth, or `''` when it has not come yet. */
const daysAfter = (birth: string, days: number) => {
  const day = new Date(Date.parse(birth) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return day <= '2025-12-10' ? day : '';
};

let pid = 0;
/** A child who has had every dose that was due, unless `fields` says otherwise. */
const record = (
  hoscode: string,
  birth: string,
  fields: Record<string, string> = {},
): StoredEpiRecord => ({
  hoscode,
  pid: String(++pid),
  cid: '000000*******',
  sex: '1',
  birth,
  check_vhid: '00420601',
  fields: {
    hosname: `รพ.สต. จำลอง ${hoscode}`,
    bcg_date: daysAfter(birth, 1),
    dtp1_date: daysAfter(birth, 60),
    dtp2_date: daysAfter(birth, 120),
    dtp3_date: daysAfter(birth, 180),
    rv21_date: daysAfter(birth, 60),
    rv22_date: daysAfter(birth, 120),
    rv31_date: '',
    rv32_date: '',
    rv33_date: '',
    mmr1_date: daysAfter(birth, 270),
    ...fields,
  },
});

export const RECORDS: Partial<Record<RuleAgeGroup, StoredEpiRecord[]>> = {
  '1yr': [
    // The first and the last day of the Cohort Birth Range and of each quarter, and the days beside them
    record('06422', '2024-09-30'),
    record('06422', '2024-10-01'),
    record('00001', '2024-12-31', { rv22_date: '' }),
    record('00001', '2025-01-01', {
      ...{ rv21_date: '', rv22_date: '' },
      ...{ rv31_date: '2025-03-01', rv32_date: '2025-05-01', rv33_date: '2025-07-01' },
    }),
    record('10001', '2025-03-31'),
    record('10001', '2025-04-01', { bcg_date: '' }),
    record('06422', '2025-06-30'),
    record('06422', '2025-07-01'),
    record('00001', '2025-09-30'),
    record('00001', '2025-10-01'),
    // Of the Target Age of MMR on the evaluation day, and one day short of it
    record('00001', '2025-03-10', { mmr1_date: '' }),
    record('00001', '2025-03-11', { mmr1_date: '' }),
    // A date warning: a dose before birth, and two doses on one day
    record('06422', '2025-02-01', { bcg_date: '2025-01-02' }),
    record('10001', '2025-01-15', { dtp2_date: '2025-03-16' }),
    // Children of a file without the MMR column, of whom the first also lacks a dose
    ...['', '2025-01-02'].map((bcg_date) => {
      const { fields, ...rest } = record('00588', '2025-01-01', { bcg_date });
      return {
        ...rest,
        fields: Object.fromEntries(Object.entries(fields).filter(([name]) => name !== 'mmr1_date')),
      };
    }),
  ],
  '2yr': [record('06422', '2023-10-01'), record('06422', '2024-07-15', { bcg_date: '' })],
  // Active Records, but nobody in the Cohort Birth Range: summaries of real zeroes
  '3yr': [record('06422', '2020-01-01')],
};

type RuleEntry = SaveRules['rules'][number];
const rule = (
  view_type: 1 | 2,
  display_name: string,
  required_fields: string[],
  target_age_months: number,
  overrides: Partial<RuleEntry> = {},
) => ({
  rule_id: `V${view_type}-${display_name}`,
  view_type,
  vaccine_group: display_name.split(' ')[0]!,
  display_name,
  required_fields,
  logic_type: 'ALL' as RuleEntry['logic_type'],
  target_age_months,
  ...overrides,
});

const rota: Partial<RuleEntry> = {
  logic_type: 'BRANCH',
  branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
};

export const RULES = {
  '1yr': [
    rule(1, 'BCG', ['bcg_date'], 0),
    rule(1, 'DTP เข็ม 1', ['dtp1_date'], 2),
    rule(1, 'DTP เข็ม 2', ['dtp2_date'], 4),
    rule(1, 'DTP เข็ม 3', ['dtp3_date'], 6),
    rule(1, 'Rota', ['rv21_date', 'rv22_date'], 6, rota),
    rule(1, 'MMR', ['mmr1_date'], 9),
    rule(1, 'BCG เลิกใช้', ['bcg_date'], 0, { is_active: false }),
    rule(2, 'BCG', ['bcg_date'], 0),
    rule(2, 'DTP 3 เข็ม', ['dtp1_date', 'dtp2_date', 'dtp3_date'], 6),
    rule(2, 'Rota', ['rv21_date', 'rv22_date'], 6, rota),
    rule(2, 'MMR', ['mmr1_date'], 9, { born_on_or_after: '2024-12-01' }),
  ],
  '2yr': [rule(1, 'BCG 2 ปี', ['bcg_date'], 0), rule(2, 'BCG 2 ปี', ['bcg_date'], 0)],
} satisfies Partial<Record<RuleAgeGroup, unknown[]>>;
