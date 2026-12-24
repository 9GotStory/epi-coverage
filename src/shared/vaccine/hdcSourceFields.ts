import type { RuleAgeGroup } from '../vaccineRules';

export type EpiAge = 1 | 2 | 3 | 5;

export const AGE_OF: Record<RuleAgeGroup, EpiAge> = { '1yr': 1, '2yr': 2, '3yr': 3, '5yr': 5 };

/** Every dose that HDC exports, with the youngest Age Group that has it. */
const DOSES: [dose: string, fromAge: number][] = [
  ...['bcg', 'hbv1', 'hbv2', 'hbv3', 'hbv4', 'dtp1', 'dtp2', 'dtp3'].map(from(1)),
  ...[from(2)('dtp4'), from(5)('dtp5')],
  ...['hib1', 'hib2', 'hib3', 'ipv1', 'ipv2', 'opv1', 'opv2', 'opv3'].map(from(1)),
  ...[from(2)('opv4'), from(5)('opv5'), from(1)('mmr1'), from(2)('mmr2')],
  ...['rv21', 'rv22', 'rv31', 'rv32', 'rv33', 'pcv1', 'pcv2', 'pcv3'].map(from(1)),
  ...[from(5)('pcv4'), from(2)('je1'), from(2)('je2'), from(3)('je3')],
  ...[from(2)('j11'), from(3)('j12')],
];

function from(age: number) {
  return (dose: string): [string, number] => [dose, age];
}

/** Doses whose `_hospcode` column has always stood beside the date, not at the end. */
const FACILITY_BESIDE_DATE = ['bcg', 'dtp4', 'dtp5', 'opv4', 'opv5', 'mmr2', 'j11', 'j12'];

/** The columns that a source file of this Age Group can have, in the order in which exports show them. */
export function hdcSourceFields(age: EpiAge): string[] {
  const doses = DOSES.filter(([, fromAge]) => fromAge <= age).map(([dose]) => dose);
  return [
    ...new Set([
      ...['hoscode', 'hosname', 'pid', 'cid', 'name', 'lname', 'sex', 'birth', 'check_vhid'],
      ...doses.flatMap((dose) =>
        FACILITY_BESIDE_DATE.includes(dose)
          ? [`${dose}_date`, `${dose}_hospcode`]
          : [`${dose}_date`],
      ),
      ...['result', 'addr', 'check_typearea', 'nation', 'discharge'],
      ...['g_hbv', 'g_dtp', 'g_hib', 'g_opv', 'g_mmr', 'g_rv', 'g_pcv'],
      ...doses.flatMap((dose) => [`${dose}_hospcode`, `${dose}_input_hosp`]),
    ]),
  ];
}
