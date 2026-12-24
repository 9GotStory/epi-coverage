import type { VaccineBreakdownEntry } from '../types/dashboardSummary';
import type { OpenDataTable } from '@shared/openData';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';

export const HDC_EPI1_REPORT_ID = 'c88658f4d09acb8c76e6c06ffb58ebaf';
export const HDC_SONG_DISTRICT_PREFIX = '5406';
const MONTHS = ['10', '11', '12', '01', '02', '03', '04', '05', '06', '07', '08', '09'] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Crosswalk of HDC AGGREGATE COLUMN contracts by AGE REPORT, not a duplicate
 * source of vaccine display names. The visible vaccine list and identity come
 * exclusively from snapshot metric_key + current active vaccine_rules.
 *
 * Only verified pairs appear here. For FY2569, the three historically
 * withheld mappings have been cross-checked against HDC s_epi1 and HDC
 * person-level export data by cohort birth month (12/12 exact count parity):
 * DTP3 ↔ dtp_hb3, IPV2 ↔ ipv, OPV3 ↔ opv3.
 * Upstream HDC indicators can still use different clinical validity rules
 * than EPI; show both sources without replacing the EPI evaluation.
 */
type HdcAgeGroup = '1yr' | '2yr' | '3yr' | '5yr';
interface HdcRuleShape {
  code: string;
  vaccineGroup: string;
  fields: readonly string[];
  logic: 'ALL' | 'BRANCH';
  branch?: readonly string[];
}
interface HdcMetricRuleMapping extends HdcRuleShape {
  metric: string;
  // Codes older seeds wrote for the same field; already-configured years keep them.
  legacyCodes?: readonly string[];
  // Whole rule shapes older seeds wrote for the same metric; years not yet edited keep them.
  legacyShapes?: readonly HdcRuleShape[];
}

interface HdcAgeReport {
  table: OpenDataTable;
  reportId: string;
  mappings: readonly HdcMetricRuleMapping[];
}

const pair = (
  metric: string,
  code: string,
  vaccineGroup: string,
  field: string,
): HdcMetricRuleMapping => ({ metric, code, vaccineGroup, fields: [field], logic: 'ALL' });

const branch = (
  metric: string,
  code: string,
  vaccineGroup: string,
  fields: readonly string[],
  alternative: readonly string[],
): HdcMetricRuleMapping => ({
  metric,
  code,
  vaccineGroup,
  fields,
  logic: 'BRANCH',
  branch: alternative,
});

export const HDC_AGE_REPORTS: Record<HdcAgeGroup, HdcAgeReport> = {
  '1yr': {
    table: 's_epi1',
    reportId: HDC_EPI1_REPORT_ID,
    mappings: [
      pair('bcg', '010', 'BCG', 'bcg_date'),
      pair('hbv', '041', 'HBV', 'hbv1_date'),
      pair('hbv2', '042', 'HBV', 'hbv2_date'),
      // HOSxP age-4mo/age-6mo physical column swap is verified in
      // docs/hdc-column-upgrade.md. These are DOSE labels, not field suffixes.
      // Codes follow the HDC 2569 code table (Issue #109); seeds before it
      // labelled the same fields 043/044.
      { ...pair('hbv3', '092/D22/D52', 'HBV', 'hbv4_date'), legacyCodes: ['043'] },
      { ...pair('hbv4', '043/093/D23/D53', 'HBV', 'hbv3_date'), legacyCodes: ['044'] },
      pair('dtp1', '031', 'DTP', 'dtp1_date'),
      pair('dtp2', '032', 'DTP', 'dtp2_date'),
      // HDC groups the third DTP-HB dose under dtp_hb3 (not dtp3).
      pair('dtp_hb3', '033', 'DTP', 'dtp3_date'),
      pair('hib1', 'D21', 'Hib', 'hib1_date'),
      pair('hib2', 'D22', 'Hib', 'hib2_date'),
      pair('hib3', 'D23', 'Hib', 'hib3_date'),
      pair('ipv1', 'I11', 'IPV', 'ipv1_date'),
      // HDC labels the second IPV metric simply `ipv`; `ipv1` is first dose.
      pair('ipv', 'I12', 'IPV', 'ipv2_date'),
      pair('opv3', '083', 'OPV', 'opv3_date'),
      pair('mmr', '061', 'MMR', 'mmr1_date'),
      pair('pcv1', 'P11', 'PCV', 'pcv1_date'),
      pair('pcv2', 'P12', 'PCV', 'pcv2_date'),
      pair('pcv3', 'P13', 'PCV', 'pcv3_date'),
      branch('rota1', 'R11/R21', 'Rota', ['rv21_date'], ['rv31_date']),
      branch(
        'rota',
        'R12/R23',
        'Rota',
        ['rv21_date', 'rv22_date'],
        ['rv31_date', 'rv32_date', 'rv33_date'],
      ),
    ],
  },
  '2yr': {
    table: 's_epi2',
    reportId: '71e49e4b61aafee17761601c506d5f85',
    mappings: [
      pair('mmr1', '061', 'MMR', 'mmr1_date'),
      pair('mmr2', '073', 'MMR', 'mmr2_date'),
      pair('dtp4', '034', 'DTP', 'dtp4_date'),
      pair('opv4', '084', 'OPV', 'opv4_date'),
      branch('je2', 'J11/051', 'JE', ['j11_date'], ['je1_date', 'je2_date']),
    ],
  },
  '3yr': {
    table: 's_epi3',
    reportId: '267ce09f2a704eb7783997e25d1f18ba',
    mappings: [
      // LAJE-only since Issue #127; seeds before it wrote BRANCH j12_date | je3_date, J12/053.
      {
        ...pair('je3', 'J12', 'JE', 'j12_date'),
        legacyShapes: [
          {
            code: 'J12/053',
            vaccineGroup: 'JE',
            fields: ['j12_date'],
            logic: 'BRANCH',
            branch: ['je3_date'],
          },
        ],
      },
    ],
  },
  '5yr': {
    table: 's_epi5',
    reportId: 'c47283d3c2c1e6528ddcf88c254f21b3',
    mappings: [pair('dtp5', '035', 'DTP', 'dtp5_date'), pair('opv5', '085', 'OPV', 'opv5_date')],
  },
};

export function getHdcAgeReport(ageGroup: string): HdcAgeReport | null {
  return ageGroup in HDC_AGE_REPORTS ? HDC_AGE_REPORTS[ageGroup as HdcAgeGroup] : null;
}

export interface HdcAgeAnnualReference {
  ageGroup: HdcAgeGroup;
  table: string;
  reportId: string;
  fiscalYear: number;
  target: number;
  numerators: Record<string, number>;
  dateCom: string;
  rowCount: number;
}

function checkCounts(row: Record<string, unknown>, field: string): number {
  const val = row[field];
  if (!(typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val)))) {
    throw new Error('จำนวนจาก HDC OpenData ไม่ครบหรือมีรูปแบบไม่ถูกต้อง');
  }
  const n = Number(val);
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Error('จำนวนจาก HDC OpenData ไม่ใช่จำนวนเต็มที่ถูกต้อง');
  return n;
}

/** Sum 12 monthly numerator/target pairs in the same official age report. */
export function summarizeHdcAgeAnnual(
  rows: unknown[],
  fiscalYear: number,
  ageGroup: string,
): HdcAgeAnnualReference | null {
  const config = getHdcAgeReport(ageGroup);
  if (!config || !Number.isInteger(fiscalYear) || fiscalYear < 2500 || !Array.isArray(rows))
    return null;
  const seen = new Set<string>();
  const numerators: Record<string, number> = Object.fromEntries(
    config.mappings.map((x) => [x.metric, 0]),
  );
  let total = 0;
  let dateCom = '';
  let rowCount = 0;
  for (const input of rows) {
    const row = asRecord(input);
    if (
      !row ||
      row.id !== config.reportId ||
      String(row.b_year) !== String(fiscalYear) ||
      !String(row.areacode ?? '').startsWith(HDC_SONG_DISTRICT_PREFIX)
    )
      continue;
    // Source date_com in s_epi2/3/5 is YYYYMMDDHHMM (12 digits);
    // s_epi1 uses YYYYMMDDHHMMSS (14 digits).
    if (
      typeof row.hospcode !== 'string' ||
      !/^\d{5}$/.test(row.hospcode) ||
      typeof row.areacode !== 'string' ||
      !/^\d{8}$/.test(row.areacode) ||
      typeof row.date_com !== 'string' ||
      !/^\d{12}(?:\d{2})?$/.test(row.date_com)
    ) {
      throw new Error('รหัสหน่วยบริการ พื้นที่ หรือรอบประมวลผล HDC ไม่ถูกต้อง');
    }
    const location = `${row.hospcode}|${row.areacode}`;
    if (seen.has(location)) throw new Error('แหล่ง HDC มีข้อมูลซ้ำของหน่วยบริการและพื้นที่');
    seen.add(location);
    if (dateCom && row.date_com !== dateCom) throw new Error('แหล่ง HDC มีข้อมูลคนละรอบประมวลผล');
    dateCom = row.date_com;
    for (const month of MONTHS) {
      const denominator = checkCounts(row, `target${month}`);
      total += denominator;
      if (!Number.isSafeInteger(total)) throw new Error('จำนวนรวม HDC เกินขอบเขตที่รองรับ');
      for (const mapping of config.mappings) {
        const metricValue = checkCounts(row, `${mapping.metric}_${month}`);
        if (metricValue > denominator) throw new Error('ตัวตั้ง HDC มากกว่าตัวหารในเดือนเดียวกัน');
        numerators[mapping.metric] += metricValue;
        if (!Number.isSafeInteger(numerators[mapping.metric]))
          throw new Error('จำนวนรวม HDC เกินขอบเขตที่รองรับ');
      }
    }
    rowCount++;
  }
  if (!rowCount) return null;
  if (total === 0) throw new Error('HDC ไม่มีประชากรเป้าหมายสำหรับรายงานนี้');
  return {
    ageGroup: ageGroup as HdcAgeGroup,
    table: config.table,
    reportId: config.reportId,
    fiscalYear,
    target: total,
    numerators,
    dateCom,
    rowCount,
  };
}

function sameStrings(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function shapeMatches(shape: HdcRuleShape, codes: readonly string[], rule: VaccineRule): boolean {
  return (
    codes.includes(rule.hdc_code) &&
    shape.vaccineGroup === rule.vaccine_group &&
    shape.logic === rule.logic_type &&
    sameStrings(shape.fields, rule.required_fields) &&
    sameStrings(shape.branch, rule.branch_alt_fields)
  );
}

/**
 * Resolve an OpenData metric from EXACTLY one active rule matching the summary
 * identity. No matching by fuzzy name, no implicit new vaccines, no auto code
 * guessing. Missing/changed rules are explicit unsupported states in the UI.
 */
export function findHdcAgeMetric(
  item: VaccineBreakdownEntry,
  rules: VaccineRule[],
  fiscalYear: number,
  ageGroup: string,
): string | null {
  const report = getHdcAgeReport(ageGroup);
  if (!report || !item.metric_key || !Array.isArray(rules)) return null;
  const matches = rules.filter(
    (r) =>
      r.is_active === true &&
      r.view_type === 1 &&
      r.age_group === ageGroup &&
      Number(r.fiscal_year) === fiscalYear &&
      r.display_name === item.name,
  );
  if (matches.length !== 1) return null;
  const rule = matches[0];
  if ((rule.metric_key || rule.rule_id) !== item.metric_key) return null;
  const metric = report.mappings.filter(
    (m) =>
      shapeMatches(m, [m.code, ...(m.legacyCodes ?? [])], rule) ||
      (m.legacyShapes ?? []).some((shape) => shapeMatches(shape, [shape.code], rule)),
  );
  return metric.length === 1 ? metric[0].metric : null;
}

/**
 * HDC Fully Immunized report (s_epi_complete, CONTEXT.md §53): one shared table,
 * one report id per Age Group. IDs established with FY2569 parity and
 * re-verified 2026-10-31 (docs/hdc-opendata-comparison.md). A re-keyed report
 * is simply not found, never another group's number.
 */
export const HDC_FULLY_IMMUNIZED_TABLE = 's_epi_complete';
const HDC_FULLY_IMMUNIZED_REPORT_IDS: Record<HdcAgeGroup, string> = {
  '1yr': '28dd2c7955ce926456240b2ff0100bde',
  '2yr': '35f4a8d465e6e1edc05f3d8ab658c551',
  '3yr': 'd1fe173d08e959397adf34b1d77e88d7',
  '5yr': 'f033ab37c30201f73f142449d037028d',
};

export interface HdcFullyImmunizedReference {
  ageGroup: HdcAgeGroup;
  reportId: string;
  fiscalYear: number;
  result: number;
  target: number;
  dateCom: string;
  rowCount: number;
}

/** Sum the annual result/target of the Age Group's report across district rows. */
export function summarizeHdcFullyImmunized(
  rows: unknown[],
  fiscalYear: number,
  ageGroup: string,
): HdcFullyImmunizedReference | null {
  if (
    !(ageGroup in HDC_FULLY_IMMUNIZED_REPORT_IDS) ||
    !Number.isInteger(fiscalYear) ||
    fiscalYear < 2500 ||
    !Array.isArray(rows)
  )
    return null;
  const reportId = HDC_FULLY_IMMUNIZED_REPORT_IDS[ageGroup as HdcAgeGroup];
  const seen = new Set<string>();
  let result = 0;
  let target = 0;
  let dateCom = '';
  let rowCount = 0;
  for (const input of rows) {
    const row = asRecord(input);
    if (
      !row ||
      row.id !== reportId ||
      String(row.b_year) !== String(fiscalYear) ||
      !String(row.areacode ?? '').startsWith(HDC_SONG_DISTRICT_PREFIX)
    )
      continue;
    if (
      typeof row.hospcode !== 'string' ||
      !/^\d{5}$/.test(row.hospcode) ||
      typeof row.areacode !== 'string' ||
      !/^\d{8}$/.test(row.areacode) ||
      typeof row.date_com !== 'string' ||
      !/^\d{12}(?:\d{2})?$/.test(row.date_com)
    ) {
      throw new Error('รหัสหน่วยบริการ พื้นที่ หรือรอบประมวลผล HDC ไม่ถูกต้อง');
    }
    const location = `${row.hospcode}|${row.areacode}`;
    if (seen.has(location)) throw new Error('แหล่ง HDC มีข้อมูลซ้ำของหน่วยบริการและพื้นที่');
    seen.add(location);
    if (dateCom && row.date_com !== dateCom) throw new Error('แหล่ง HDC มีข้อมูลคนละรอบประมวลผล');
    dateCom = row.date_com;
    const rowTarget = checkCounts(row, 'target');
    const rowResult = checkCounts(row, 'result');
    if (rowResult > rowTarget) throw new Error('ผล HDC มากกว่าเด็กเป้าหมายของหน่วยบริการเดียวกัน');
    target += rowTarget;
    result += rowResult;
    if (!Number.isSafeInteger(target)) throw new Error('จำนวนรวม HDC เกินขอบเขตที่รองรับ');
    rowCount++;
  }
  if (!rowCount) return null;
  if (target === 0) throw new Error('HDC ไม่มีเด็กเป้าหมายสำหรับรายงานนี้');
  return {
    ageGroup: ageGroup as HdcAgeGroup,
    reportId,
    fiscalYear,
    result,
    target,
    dateCom,
    rowCount,
  };
}

export function formatHdcProcessingDate(date: string): string {
  // HDC supplies YYYYMMDDHHMM (ages 2/3/5) or YYYYMMDDHHMMSS (age 1).
  return `${date.slice(6, 8)}/${date.slice(4, 6)}/${date.slice(0, 4)} ${date.slice(8, 10)}:${date.slice(10, 12)}${date.length === 14 ? `:${date.slice(12, 14)}` : ''}`;
}
