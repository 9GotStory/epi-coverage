import type { RuleAgeGroup, RuleSuggestion, StoredVaccineRule } from '@shared/vaccineRules';

/**
 * The Vaccine Rules a Fiscal Year starts from (docs/features.md §3.1). They are a starting point: once
 * stored, the rules belong to staff (ADR-0006), and changing a default changes no stored rule.
 */
export type DefaultRule = Omit<StoredVaccineRule, 'rule_id' | 'fiscal_year' | 'metric_key'>;

/**
 * Default Target Age in months of every dose column. It must match the table of GAS
 * (docs/features.md §3.6).
 *
 * HOSxP names two HBV columns the other way round: `hbv4_date` holds the dose at 4 months and
 * `hbv3_date` the one at 6 months. `opv1_date` and `opv2_date` belong to the Old Polio Regimen. The ages
 * of the inactivated JE doses are not confirmed; 13 months only puts je2 after je1
 * (docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3, §4).
 */
export const TARGET_AGE_OF_FIELD: Record<string, number> = Object.fromEntries(
  Object.entries({
    0: ['bcg_date', 'hbv1_date'],
    2: [
      ...['hbv2_date', 'dtp1_date', 'opv1_date', 'ipv1_date', 'hib1_date'],
      ...['rv21_date', 'rv31_date', 'pcv1_date'],
    ],
    4: [
      ...['hbv4_date', 'dtp2_date', 'opv2_date', 'ipv2_date', 'hib2_date'],
      ...['rv22_date', 'rv32_date', 'pcv2_date'],
    ],
    6: ['hbv3_date', 'dtp3_date', 'opv3_date', 'hib3_date', 'rv33_date', 'pcv3_date'],
    9: ['mmr1_date'],
    12: ['j11_date', 'je1_date'],
    13: ['je2_date'],
    18: ['dtp4_date', 'opv4_date', 'mmr2_date'],
    30: ['je3_date', 'j12_date'],
    48: ['dtp5_date', 'opv5_date'],
  }).flatMap(([months, fields]) => fields.map((field) => [field, Number(months)])),
);

type DoseColumns = Pick<StoredVaccineRule, 'required_fields' | 'branch_alt_fields'>;

const fieldsOf = (rule: DoseColumns) => [...rule.required_fields, ...rule.branch_alt_fields];

/**
 * The default Target Age of a rule: that of its latest dose, or `null` when it has no known column.
 *
 * HDC counts the two inactivated JE doses together under "LAJE/JE 1 ปี", so beside je1 the 13 months of
 * je2 do not count (Issue #281). In a rule without je1 they do: the form for a new rule orders the doses
 * of different rules by Target Age.
 */
function targetAgeOf(rule: DoseColumns): number | null {
  const fields = fieldsOf(rule);
  const ages = fields
    .filter((field) => Object.hasOwn(TARGET_AGE_OF_FIELD, field))
    .filter((field) => field !== 'je2_date' || !fields.includes('je1_date'))
    .map((field) => TARGET_AGE_OF_FIELD[field]!);
  return ages.length > 0 ? Math.max(...ages) : null;
}

type Dose = Omit<DefaultRule, 'age_group' | 'view_type' | 'date_checks'>;

/** Its Target Age is the default for its dose columns. */
const dose = (
  vaccine_group: string,
  display_name: string,
  hdc_code: string,
  required_fields: string[],
  rest: Partial<Omit<Dose, 'target_age_months'>> = {},
): Dose => ({
  vaccine_group,
  display_name,
  hdc_code,
  required_fields,
  logic_type: rest.branch_alt_fields ? 'BRANCH' : 'ALL',
  branch_alt_fields: [],
  is_required_for_v2: true,
  is_active: true,
  target_age_months:
    targetAgeOf({ required_fields, branch_alt_fields: rest.branch_alt_fields ?? [] }) ?? undefined,
  note: '',
  born_on_or_after: '',
  born_before: '',
  ...rest,
});

// HDC codes: docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3
const bcg = dose('BCG', 'BCG 1 เข็ม', '010', ['bcg_date']);
const hbv = [
  dose('HBV', 'HBV เข็ม 1 (0 เดือน)', '041', ['hbv1_date']),
  dose('HBV', 'HBV เข็ม 2 (2 เดือน)', '042', ['hbv2_date']),
  dose('HBV', 'HBV เข็ม 3 (4 เดือน)', '092/D22/D52', ['hbv4_date']),
  dose('HBV', 'HBV เข็ม 4 (6 เดือน)', '043/093/D23/D53', ['hbv3_date']),
];
const dtp1To3 = [
  dose('DTP', 'DTP เข็ม 1', '031', ['dtp1_date']),
  dose('DTP', 'DTP เข็ม 2', '032', ['dtp2_date']),
  dose('DTP', 'DTP เข็ม 3', '033', ['dtp3_date']),
];
const dtp4 = dose('DTP', 'DTP เข็ม 4', '034', ['dtp4_date']);
const dtp5 = dose('DTP', 'DTP เข็ม 5', '035', ['dtp5_date']);
const hib = [
  dose('Hib', 'Hib เข็ม 1', 'D21', ['hib1_date']),
  dose('Hib', 'Hib เข็ม 2', 'D22', ['hib2_date']),
  dose('Hib', 'Hib เข็ม 3', 'D23', ['hib3_date']),
];
const ipv = [
  dose('IPV', 'IPV เข็ม 1', 'I11', ['ipv1_date']),
  dose('IPV', 'IPV เข็ม 2', 'I12', ['ipv2_date']),
];
const opv3 = dose('OPV', 'OPV เข็ม 3', '083', ['opv3_date']);
const opv4 = dose('OPV', 'OPV เข็ม 4', '084', ['opv4_date']);
const opv5 = dose('OPV', 'OPV เข็ม 5', '085', ['opv5_date']);
const mmr1 = dose('MMR', 'MMR เข็ม 1', '061', ['mmr1_date']);
const mmr2 = dose('MMR', 'MMR เข็ม 2', '073', ['mmr2_date']);
/** Outside the national plan. */
const pcv = [
  dose('PCV', 'PCV เข็ม 1', 'P11', ['pcv1_date'], { is_required_for_v2: false }),
  dose('PCV', 'PCV เข็ม 2', 'P12', ['pcv2_date'], { is_required_for_v2: false }),
  dose('PCV', 'PCV เข็ม 3', 'P13', ['pcv3_date'], { is_required_for_v2: false }),
];
/** Either the two-dose or the three-dose product. */
const rota = [
  dose('Rota', 'Rota เข็ม 1', 'R11/R21', ['rv21_date'], { branch_alt_fields: ['rv31_date'] }),
  dose('Rota', 'Rota (ครบถ้วนตามเกณฑ์)', 'R12/R23', ['rv21_date', 'rv22_date'], {
    branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
  }),
];
/** LAJE dose 1, or two doses of inactivated JE. */
const je1 = dose('JE', 'LAJE/JE 1 ปี', 'J11/051', ['j11_date'], {
  branch_alt_fields: ['je1_date', 'je2_date'],
});
// Neither accepts je3_date: HDC files never contain it, so such a rule could not be evaluated (Issue #127)
const laje2 = dose('JE', 'LAJE เข็ม 2', 'J12', ['j12_date']);
const laje1And2 = dose('JE', 'LAJE 2 เข็ม', 'J11/J12', ['j11_date', 'j12_date']);

/**
 * The Polio Regimen changed on 1 July 2023. A child born before 1 May 2023 was 2 months old by then and
 * followed the old one (ADR-0008; docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3.1).
 */
const POLIO_REGIMEN_CUT_OFF = '2023-05-01';

/** Both Polio Regimens. `removeFrom`: the first Fiscal Year without a child of the old one. */
function bothPolioRegimens(removeFrom: number): Dose[] {
  const oldRegimen = (detail: string): Pick<Dose, 'born_before' | 'note'> => ({
    born_before: POLIO_REGIMEN_CUT_OFF,
    note:
      `สูตรโปลิโอเดิม สำหรับเด็กเกิดก่อน 1 พ.ค. 2566 (${POLIO_REGIMEN_CUT_OFF}): ${detail} — ` +
      `ลบกฎนี้เมื่อกลุ่มอายุไม่มีเด็กเกิดก่อน 1 พ.ค. 2566 แล้ว (ตั้งแต่ปีงบ ${removeFrom})`,
  });
  const anyPolioDose = oldRegimen(
    'opv1_date/opv2_date คือวัคซีนโปลิโอเข็มที่ 1/2 ชนิดใดก็ได้ (OPV หรือ IPV) ตามลำดับของ HDC',
  );
  // The old regimen's one IPV dose, at 4 months, is in ipv2_date (Issue #152)
  const singleIpv = oldRegimen(
    'IPV 1 เข็มที่ 4 เดือน อยู่ใน ipv2_date — HDC นับเฉพาะรหัส I12/D32/D42/D52 ไม่นับ IPV-P (401)',
  );
  return [
    ...ipv.map((rule) => ({ ...rule, born_on_or_after: POLIO_REGIMEN_CUT_OFF })),
    dose('IPV', 'IPV 4 เดือน (สูตรเดิม)', 'I12/D32/D42/D52', ['ipv2_date'], singleIpv),
    dose('OPV', 'โปลิโอ เข็ม 1 (สูตรเดิม)', '', ['opv1_date'], anyPolioDose),
    dose('OPV', 'โปลิโอ เข็ม 2 (สูตรเดิม)', '', ['opv2_date'], anyPolioDose),
  ];
}

/** View 1 holds the doses due at that age; View 2 everything needed to be Fully Immunized. */
const DOSES: Record<RuleAgeGroup, { view1: Dose[]; view2: Dose[] }> = {
  '1yr': {
    view1: [
      { ...bcg, display_name: 'BCG' },
      ...[...hbv, ...dtp1To3, ...hib, ...ipv, opv3, mmr1, ...pcv, ...rota],
    ],
    view2: [bcg, ...hbv, ...dtp1To3, ...hib, ...ipv, opv3, mmr1, ...rota],
  },
  '2yr': {
    view1: [mmr1, mmr2, dtp4, opv4, je1],
    view2: [
      ...[bcg, ...hbv, ...dtp1To3, dtp4, ...hib, ...ipv, opv3, opv4],
      ...[mmr1, mmr2, ...rota, je1],
    ],
  },
  '3yr': {
    view1: [laje2],
    view2: [
      ...[bcg, ...hbv, ...dtp1To3, dtp4, ...hib, ...bothPolioRegimens(2570), opv3, opv4],
      ...[mmr1, mmr2, ...rota, laje1And2],
    ],
  },
  '5yr': {
    view1: [dtp5, opv5],
    view2: [
      ...[bcg, ...hbv, ...dtp1To3, dtp4, dtp5, ...hib, ...bothPolioRegimens(2572)],
      ...[opv3, opv4, opv5, mmr1, mmr2, ...rota, je1, laje2],
    ],
  },
};

/** The columns of one vaccine's doses share this prefix, such as `hbv` or `rv3`. */
const seriesOf = (field: string) =>
  /^(hbv|dtp|hib|ipv|opv|mmr|pcv|je|j1|rv2|rv3)\d+_date$/.exec(field)?.[1];

/**
 * Pairs every dose of the rule with the other doses of its series in the Age Group. The Target Age of each
 * column puts them in order, never the column number.
 */
function dateChecksOf(rule: DoseColumns, ageGroupFields: string[]) {
  const own = fieldsOf(rule);
  const pairs = ageGroupFields.flatMap((field) =>
    ageGroupFields
      .filter(
        (other) =>
          seriesOf(field) !== undefined &&
          seriesOf(field) === seriesOf(other) &&
          TARGET_AGE_OF_FIELD[field]! < TARGET_AGE_OF_FIELD[other]! &&
          (own.includes(field) || own.includes(other)),
      )
      .map((other) => ({ field, other_field: other })),
  );
  return {
    before_birth: true,
    allow_on_birth: targetAgeOf(rule) === 0,
    same_day_pairs: pairs,
    ordered_pairs: pairs,
  };
}

const allFieldsOf = (rules: DoseColumns[]) => [...new Set(rules.flatMap(fieldsOf))];

/** Suggests settings for the rules of one Age Group from their dose columns alone. */
export function suggestSettings(rules: (DoseColumns & { rule_id: string })[]): RuleSuggestion[] {
  const fields = allFieldsOf(rules);
  return rules.map((rule) => ({
    rule_id: rule.rule_id,
    target_age_months: targetAgeOf(rule),
    date_checks: dateChecksOf(rule, fields),
  }));
}

/** In the order staff see them. */
export const DEFAULT_VACCINE_RULES: DefaultRule[] = Object.entries(DOSES).flatMap(
  ([ageGroup, { view1, view2 }]) => {
    const fields = allFieldsOf([...view1, ...view2]);
    return [view1, view2].flatMap((doses, index) =>
      doses.map((rule) => ({
        ...rule,
        age_group: ageGroup as RuleAgeGroup,
        view_type: index === 0 ? (1 as const) : (2 as const),
        date_checks: dateChecksOf(rule, fields),
      })),
    );
  },
);
