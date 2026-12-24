import type { StoredEpiRecord } from '../src/shared/epiRecords';
import { AGE_OF, hdcSourceFields } from '../src/shared/vaccine/hdcSourceFields.ts';
import type { RuleAgeGroup } from '../src/shared/vaccineRules';
import { TARGET_AGE_OF_FIELD } from '../src/worker/defaultVaccineRules.ts';
import type { Statement } from './syntheticSession.ts';

/**
 * Synthetic Individual EPI Records, for the developer command (scripts/seed.ts) and the end-to-end tests
 * (e2e/localWorker.ts). The family name of a child says what the child stands for.
 */

type SyntheticChild = StoredEpiRecord & { is_active: boolean };

const FACILITIES = [
  { hoscode: '06422', hosname: 'รพ.สต. จำลอง' }, // the one of `pnpm session`
  { hoscode: '00002', hosname: 'รพ.สต. จำลองสอง' },
];

/** The dose that View 1 and View 2 of the Age Group both need. */
const LATEST_DOSE: Record<RuleAgeGroup, string> = {
  '1yr': 'mmr1_date',
  '2yr': 'mmr2_date',
  '3yr': 'j12_date',
  '5yr': 'dtp5_date',
};

/** Doses of the other product where a child gets one of two, and what HDC files never have. */
const NOT_GIVEN = /^(rv3\d|je[12])_/;
const NOT_IN_FILES = /^je3_/;

const addMonths = (day: string, months: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months); // every birth here is on a day that each month has
  return date.toISOString().slice(0, 10);
};

/** The children of one Fiscal Year and Age Group: one per result that a screen can show. */
export function syntheticChildren(ageGroup: RuleAgeGroup, fiscalYear: number): SyntheticChild[] {
  const age = AGE_OF[ageGroup];
  const firstDay = `${fiscalYear - 544}-10-01`;
  const firstBirthYear = fiscalYear - 544 - age;

  const child = (
    number: number,
    lname: string,
    facility: (typeof FACILITIES)[number],
    birth: string,
    changes: Partial<StoredEpiRecord> & { is_active?: boolean } = {},
  ): SyntheticChild => {
    const { fields: changedFields, ...changed } = changes;
    const identity = {
      hoscode: facility.hoscode,
      pid: String(number).padStart(6, '0'),
      cid: String(number).padStart(13, '0'),
      sex: number % 2 ? '1' : '2',
      birth,
      check_vhid: `${facility.hoscode}01`,
    };
    const fields: Record<string, string> = {};
    for (const field of hdcSourceFields(age)) {
      if (field in identity || NOT_IN_FILES.test(field)) continue;
      const dose = field.replace(/_(date|hospcode|input_hosp)$/, '_date');
      const dueAt = TARGET_AGE_OF_FIELD[dose];
      const given = dueAt === undefined ? '' : addMonths(birth, dueAt);
      if (!given || given >= firstDay || NOT_GIVEN.test(field)) fields[field] = '';
      else fields[field] = field === dose ? given : facility.hoscode;
    }
    Object.assign(fields, {
      hosname: facility.hosname,
      name: `เด็กจำลอง${number}`,
      lname,
      result: 'ผ่าน',
      addr: `${number} หมู่ 1`,
      check_typearea: '1',
      nation: '099',
      discharge: '9',
      ...changedFields,
    });
    return { ...identity, is_active: true, ...changed, fields };
  };

  const [first, second] = FACILITIES as [(typeof FACILITIES)[0], (typeof FACILITIES)[0]];
  const inOctober = `${firstBirthYear}-10-15`;
  const inNovember = `${firstBirthYear}-11-15`;
  const inDecember = `${firstBirthYear}-12-15`;
  const inSeptember = `${firstBirthYear + 1}-09-15`;
  const latestDose = LATEST_DOSE[ageGroup];

  const children = [
    child(1, 'ครบ', first, inOctober),
    child(2, 'ขาดเข็ม', first, inOctober, { fields: { [latestDose]: '', result: 'ไม่ผ่าน' } }),
    child(3, 'วันที่ซ้ำ', first, inNovember, {
      fields: { dtp2_date: addMonths(inNovember, 2), result: '' },
    }),
    child(4, 'ผลขัดกัน', first, inNovember, { fields: { [latestDose]: '' } }),
    child(5, 'ไม่มีคอลัมน์', first, inDecember, { fields: { result: '' } }),
    child(6, 'เลขปิดบัง', second, inOctober, { cid: '000000*******' }),
    child(7, 'ไม่มีพีไอดี', second, inDecember, { pid: '' }),
    // Pending when the Fiscal Year begins; later the doses that become due are missing. In 5yr nobody is
    // pending: every default rule is due by 48 months, the age of the youngest child.
    ...(ageGroup === '5yr'
      ? []
      : [child(8, 'เกิดปลายปี', second, inSeptember, { fields: { result: '' } })]),
    child(9, 'ปิดใช้งาน', second, inOctober, { is_active: false }),
  ];
  // Child 5 comes from a file without the Hib columns
  const { fields } = children[4]!;
  for (const field of Object.keys(fields)) if (field.startsWith('hib')) delete fields[field];
  return children;
}

const batchOf = (ageGroup: RuleAgeGroup, fiscalYear: number) =>
  `synthetic-${ageGroup}-${fiscalYear}`;

/**
 * Writes the synthetic children of one Fiscal Year and Age Group in place of the ones written before, and
 * the Audit Log event of their Batch, which gives them an As-of Date. It touches no other record.
 */
export function seedRecords(
  ageGroup: RuleAgeGroup,
  fiscalYear: number,
  importedAt = new Date().toISOString(),
): Statement[] {
  const batch = batchOf(ageGroup, fiscalYear);
  return [
    ...FACILITIES.map(({ hoscode, hosname }) => ({
      sql: 'INSERT OR IGNORE INTO facilities (hoscode, hosname, is_active) VALUES (?, ?, 1)',
      params: [hoscode, hosname],
    })),
    { sql: 'DELETE FROM epi_records WHERE batch_id = ?', params: [batch] },
    {
      sql: `INSERT INTO epi_records
              (age_group, fiscal_year, hoscode, pid, cid, sex, birth, check_vhid, fields, is_active,
               batch_id, last_seen_batch, deactivated_by_batch)
            SELECT ?1, ?2, value ->> 'hoscode', value ->> 'pid', value ->> 'cid', value ->> 'sex',
                   value ->> 'birth', value ->> 'check_vhid', value -> 'fields', value ->> 'is_active',
                   ?3, ?3, iif(value ->> 'is_active', NULL, ?3)
            FROM json_each(?4)`,
      params: [
        ageGroup,
        String(fiscalYear),
        batch,
        JSON.stringify(syntheticChildren(ageGroup, fiscalYear)),
      ],
    },
    {
      sql: `INSERT OR REPLACE INTO audit_logs
              (log_id, user_id, email, action, details, timestamp, age_group, fiscal_year)
            VALUES (?1, 'synthetic-seed', 'synthetic-seed@example.test', 'cleanup_epi_data',
                    'Batch ' || ?1 || ': 1 deactivated (sync).', ?2, ?3, ?4)`,
      params: [batch, importedAt, ageGroup, String(fiscalYear)],
    },
  ];
}
