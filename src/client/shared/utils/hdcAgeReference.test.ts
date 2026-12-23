import { describe, expect, it } from 'vitest';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import type { VaccineBreakdownEntry } from '../types/dashboardSummary';
import {
  getHdcAgeReport,
  summarizeHdcAgeAnnual,
  findHdcAgeMetric,
  HDC_AGE_REPORTS,
} from './hdcAnnualReference';

const months = ['10', '11', '12', '01', '02', '03', '04', '05', '06', '07', '08', '09'];
function example(age: '1yr' | '2yr' | '3yr' | '5yr', overrides: Record<string, unknown> = {}) {
  const config = HDC_AGE_REPORTS[age];
  const row: Record<string, unknown> = {
    id: config.reportId,
    b_year: '2569',
    hospcode: '06413',
    areacode: '54060101',
    date_com: age === '1yr' ? '20261007231223' : '202610072313',
  };
  for (const m of months) {
    row['target' + m] = 0;
    for (const mapping of config.mappings) row[mapping.metric + '_' + m] = 0;
  }
  return { ...row, target10: 4, ...overrides };
}
function rule(age: string, metric: string, overrides: Partial<VaccineRule> = {}): VaccineRule {
  const map = getHdcAgeReport(age)!.mappings.find((m) => m.metric === metric)!;
  return {
    rule_id: `rule-${age}-${metric}`,
    fiscal_year: 2569,
    age_group: age,
    view_type: 1,
    vaccine_group: map.vaccineGroup,
    display_name: `name-${metric}`,
    hdc_code: map.code,
    required_fields: [...map.fields],
    logic_type: map.logic,
    branch_alt_fields: [...(map.branch ?? [])],
    is_required_for_v2: true,
    is_active: true,
    ...overrides,
  };
}
function item(r: VaccineRule): VaccineBreakdownEntry {
  return { name: r.display_name, metric_key: r.rule_id, passed: 3, total: 4, coverage: 75 };
}

describe('HDC age-specific annual references', () => {
  it.each([
    ['1yr', 's_epi1', 'bcg', '20261007231223'],
    ['2yr', 's_epi2', 'dtp4', '202610072313'],
    ['3yr', 's_epi3', 'je3', '202610072313'],
    ['5yr', 's_epi5', 'opv5', '202610072313'],
  ] as const)(
    'supports HDC age %s from correct report with %s and %s',
    (age, table, metric, date) => {
      const ref = summarizeHdcAgeAnnual([example(age, { [metric + '_10']: 3 })], 2569, age);
      expect(ref?.table).toBe(table);
      expect(ref?.target).toBe(4);
      expect(ref?.numerators[metric]).toBe(3);
      expect(ref?.dateCom).toBe(date);
      expect(ref?.rowCount).toBe(1);
    },
  );

  it('sums monthly counters across rows; ignores different report/year/district rows', () => {
    const rows = [
      example('2yr', { dtp4_10: 3 }),
      example('2yr', { hospcode: '06414', areacode: '54060102', target10: 2, dtp4_10: 2 }),
      example('2yr', { areacode: '54070101', target10: 500, dtp4_10: 500 }),
      example('2yr', { b_year: '2568', target10: 500, dtp4_10: 500 }),
      example('2yr', { id: 'other-report', target10: 500, dtp4_10: 500 }),
    ];
    const out = summarizeHdcAgeAnnual(rows, 2569, '2yr');
    expect(out?.target).toBe(6);
    expect(out?.numerators.dtp4).toBe(5);
    expect(out?.rowCount).toBe(2);
    expect(summarizeHdcAgeAnnual([example('2yr', { b_year: '2570' })], 2569, '2yr')).toBeNull();
    expect(summarizeHdcAgeAnnual([example('2yr')], 2569, 'unexpected')).toBeNull();
  });

  it('fails closed on incomplete count, malformed source row, duplicate, mixed upstream cycle, impossible numerator', () => {
    const incomplete: Record<string, unknown> = example('3yr');
    delete incomplete['je3_09'];
    expect(() => summarizeHdcAgeAnnual([incomplete], 2569, '3yr')).toThrow();
    expect(() => summarizeHdcAgeAnnual([example('2yr', { mmr1_10: null })], 2569, '2yr')).toThrow();
    expect(() => summarizeHdcAgeAnnual([example('2yr', { dtp4_10: -1 })], 2569, '2yr')).toThrow();
    expect(() => summarizeHdcAgeAnnual([example('2yr', { dtp4_10: 5 })], 2569, '2yr')).toThrow();
    expect(() =>
      summarizeHdcAgeAnnual([example('2yr', { date_com: 'invalid' })], 2569, '2yr'),
    ).toThrow();
    expect(() => summarizeHdcAgeAnnual([example('2yr'), example('2yr')], 2569, '2yr')).toThrow();
    expect(() =>
      summarizeHdcAgeAnnual(
        [example('2yr'), example('2yr', { areacode: '54060102', date_com: '202610082313' })],
        2569,
        '2yr',
      ),
    ).toThrow();
    const zero = example('5yr', { target10: 0 });
    expect(() => summarizeHdcAgeAnnual([zero], 2569, '5yr')).toThrow();
  });
});

/**
 * Aggregate birth-month counts (FY2569) independently reconciled against
 * person-level HDC exports. No identifying or clinical person-level data here.
 * The test locks correct source field naming even where HDC differs from EPI.
 */
describe('HDC and imported EPI FY2569 birth-month reconciliation', () => {
  it('retains 12-month count parity for DTP3 ↔ dtp_hb3, IPV2 ↔ ipv, OPV3 ↔ opv3', () => {
    const sourceMonths = [
      // Birth cohort month, target, DTP3, IPV1, IPV2, OPV3
      [17, 17, 17, 15, 17],
      [14, 14, 12, 14, 14],
      [17, 16, 13, 14, 16],
      [16, 16, 14, 14, 16],
      [9, 9, 7, 9, 9],
      [14, 14, 13, 14, 14],
      [10, 10, 9, 10, 10],
      [20, 20, 19, 20, 20],
      [13, 13, 11, 12, 13],
      [12, 12, 12, 12, 12],
      [20, 19, 19, 19, 19],
      [19, 18, 15, 19, 18],
    ];
    const fields: Record<string, unknown> = {};
    sourceMonths.forEach(([target, dtp3, ipv1, ipv2, opv3], index) => {
      const month = months[index];
      fields['target' + month] = target;
      fields['dtp_hb3_' + month] = dtp3;
      fields['ipv1_' + month] = ipv1;
      fields['ipv_' + month] = ipv2;
      fields['opv3_' + month] = opv3;
    });
    const annual = summarizeHdcAgeAnnual([example('1yr', fields)], 2569, '1yr');
    expect(annual?.target).toBe(181);
    expect(annual?.numerators.dtp_hb3).toBe(178);
    expect(annual?.numerators.ipv1).toBe(161);
    expect(annual?.numerators.ipv).toBe(172);
    expect(annual?.numerators.opv3).toBe(178);
    expect(sourceMonths).toHaveLength(12);
  });
});

describe('mapping source is vaccine_rules and is evidence-gated', () => {
  it('maps HBV dose 3/4 with the documented HOSxP field swap, not by suffix inference', () => {
    const third = rule('1yr', 'hbv3');
    const fourth = rule('1yr', 'hbv4');
    expect(third.required_fields).toEqual(['hbv4_date']);
    expect(fourth.required_fields).toEqual(['hbv3_date']);
    expect(findHdcAgeMetric(item(third), [third], 2569, '1yr')).toBe('hbv3');
    expect(findHdcAgeMetric(item(fourth), [fourth], 2569, '1yr')).toBe('hbv4');
    expect(
      findHdcAgeMetric(item(third), [{ ...third, required_fields: ['hbv3_date'] }], 2569, '1yr'),
    ).toBeNull();
  });

  it.each([
    ['HDC 2569 code table (Issue #109)', '092/D22/D52', '043/093/D23/D53'],
    ['legacy seed codes in already-configured years', '043', '044'],
  ])('maps HBV 4/6-month rules labelled with the %s', (_, fourMonth, sixMonth) => {
    const third = rule('1yr', 'hbv3', { hdc_code: fourMonth });
    const fourth = rule('1yr', 'hbv4', { hdc_code: sixMonth });
    expect(findHdcAgeMetric(item(third), [third], 2569, '1yr')).toBe('hbv3');
    expect(findHdcAgeMetric(item(fourth), [fourth], 2569, '1yr')).toBe('hbv4');
  });

  it("does not map an HBV code onto the other dose's field", () => {
    const third = rule('1yr', 'hbv3', { hdc_code: '043/093/D23/D53' });
    const fourth = rule('1yr', 'hbv4', { hdc_code: '092/D22/D52' });
    expect(findHdcAgeMetric(item(third), [third], 2569, '1yr')).toBeNull();
    expect(findHdcAgeMetric(item(fourth), [fourth], 2569, '1yr')).toBeNull();
  });

  it('matches single active rule by fiscal year, age, code, group, branch, and persisted metric key', () => {
    const r = rule('2yr', 'je2');
    expect(findHdcAgeMetric(item(r), [r], 2569, '2yr')).toBe('je2');
    expect(findHdcAgeMetric(item(r), [{ ...r, branch_alt_fields: [] }], 2569, '2yr')).toBeNull();
    expect(findHdcAgeMetric(item(r), [r], 2570, '2yr')).toBeNull();
    expect(findHdcAgeMetric({ ...item(r), metric_key: undefined }, [r], 2569, '2yr')).toBeNull();
    expect(findHdcAgeMetric(item(r), [r, { ...r, rule_id: 'other' }], 2569, '2yr')).toBeNull();
    expect(findHdcAgeMetric(item(r), [{ ...r, is_active: false }], 2569, '2yr')).toBeNull();
    expect(findHdcAgeMetric(item(r), [{ ...r, hdc_code: 'unknown' }], 2569, '2yr')).toBeNull();
    expect(findHdcAgeMetric(item(r), [{ ...r, metric_key: 'new-key' }], 2569, '2yr')).toBeNull();
    expect(findHdcAgeMetric(item(r), [r], 2569, '3yr')).toBeNull();
  });

  it('supports source-backed 3yr JE, 5yr DTP5 and verified HDC reporting names for all 1yr vaccine rows', () => {
    const r3 = rule('3yr', 'je3'),
      r5 = rule('5yr', 'dtp5');
    expect(findHdcAgeMetric(item(r3), [r3], 2569, '3yr')).toBe('je3');
    expect(findHdcAgeMetric(item(r5), [r5], 2569, '5yr')).toBe('dtp5');
    // FY2569 HDC vs imported child birth-cohort parity: exact in all 12 months.
    const dtp3 = rule('1yr', 'dtp_hb3');
    const ipv2 = rule('1yr', 'ipv');
    const opv3 = rule('1yr', 'opv3');
    expect(findHdcAgeMetric(item(dtp3), [dtp3], 2569, '1yr')).toBe('dtp_hb3');
    expect(findHdcAgeMetric(item(ipv2), [ipv2], 2569, '1yr')).toBe('ipv');
    expect(findHdcAgeMetric(item(opv3), [opv3], 2569, '1yr')).toBe('opv3');
    // Wrong vaccine code or wrong physical input column must remain rejected.
    expect(findHdcAgeMetric(item(dtp3), [{ ...dtp3, hdc_code: '032' }], 2569, '1yr')).toBeNull();
    expect(
      findHdcAgeMetric(item(ipv2), [{ ...ipv2, required_fields: ['ipv1_date'] }], 2569, '1yr'),
    ).toBeNull();
    expect(
      findHdcAgeMetric(item(opv3), [{ ...opv3, required_fields: ['opv1_date'] }], 2569, '1yr'),
    ).toBeNull();
  });

  // Issue #127: staff edit the 3yr View 1 JE rule in place to LAJE-only; years not
  // yet edited keep the old BRANCH j12 | je3 shape. Both resolve to s_epi3 `je3`.
  const lajeDose2: Partial<VaccineRule> = {
    display_name: 'LAJE เข็ม 2',
    vaccine_group: 'JE',
    hdc_code: 'J12',
    logic_type: 'ALL',
    required_fields: ['j12_date'],
    branch_alt_fields: [],
  };
  it('maps the LAJE-only 3yr View 1 rule (ALL j12_date, J12) to s_epi3 je3', () => {
    const r = rule('3yr', 'je3', lajeDose2);
    expect(findHdcAgeMetric(item(r), [r], 2569, '3yr')).toBe('je3');
  });

  it('still maps a year whose 3yr View 1 rule keeps the old BRANCH j12_date | je3_date, J12/053', () => {
    const r = rule('3yr', 'je3', {
      display_name: 'LAJE เข็ม 2 / JE เข็ม 3',
      vaccine_group: 'JE',
      hdc_code: 'J12/053',
      logic_type: 'BRANCH',
      required_fields: ['j12_date'],
      branch_alt_fields: ['je3_date'],
    });
    expect(findHdcAgeMetric(item(r), [r], 2569, '3yr')).toBe('je3');
  });

  it.each([
    ['ALL with an extra field', { required_fields: ['j11_date', 'j12_date'] }],
    ['the wrong code', { hdc_code: 'J11' }],
    ['the old code on the new shape', { hdc_code: 'J12/053' }],
    ['the new code on the old shape', { logic_type: 'BRANCH', branch_alt_fields: ['je3_date'] }],
  ] as [string, Partial<VaccineRule>][])(
    'does not guess a 3yr JE metric for a near miss: %s',
    (_, miss) => {
      const r = rule('3yr', 'je3', { ...lajeDose2, ...miss });
      expect(findHdcAgeMetric(item(r), [r], 2569, '3yr')).toBeNull();
    },
  );

  it('allows future fiscal years only when they own an explicitly matching active rule', () => {
    const r = rule('5yr', 'opv5', { fiscal_year: 2570, rule_id: 'new-year-id' });
    expect(findHdcAgeMetric(item(r), [r], 2570, '5yr')).toBe('opv5');
    expect(findHdcAgeMetric(item(r), [r], 2569, '5yr')).toBeNull();
  });
});
