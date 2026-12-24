// @vitest-environment node
/** Issue #245 — what the synthetic children stand for, judged by the default Vaccine Rules and the rule engine. */
import { describe, expect, it } from 'vitest';
import { storedEpiRecordSchema, toEpiRecord } from '@shared/epiRecords';
import { evaluateDynamicV1, evaluateDynamicV2, markSourceAware } from '@shared/vaccine/ruleEngine';
import type { RuleAgeGroup } from '@shared/vaccineRules';
import { DEFAULT_VACCINE_RULES } from '../src/worker/defaultVaccineRules';
import { syntheticChildren } from './syntheticRecords';

const AGE_GROUPS: RuleAgeGroup[] = ['1yr', '2yr', '3yr', '5yr'];

/** The first day of Fiscal Year 2570. */
const FIRST_DAY = '2026-10-01';

function judged(ageGroup: RuleAgeGroup) {
  const rules = markSourceAware(
    DEFAULT_VACCINE_RULES.filter((rule) => rule.age_group === ageGroup).map((rule, index) => ({
      ...rule,
      rule_id: String(index),
      fiscal_year: 2570,
      metric_key: String(index),
    })),
  );
  return Object.fromEntries(
    syntheticChildren(ageGroup, 2570).map((child) => {
      const record = toEpiRecord(storedEpiRecordSchema.parse(child), ageGroup);
      const view1 = evaluateDynamicV1(record, rules, FIRST_DAY);
      const view2 = evaluateDynamicV2(record, rules, FIRST_DAY);
      return [child.fields.lname, { view1, view2 }];
    }),
  );
}

describe.each(AGE_GROUPS)('the synthetic children of %s', (ageGroup) => {
  it('show every result of View 2 when the Fiscal Year begins, and an HDC Result Mismatch', () => {
    const shown = Object.entries(judged(ageGroup)).map(([name, { view2 }]) => [
      name,
      view2.status,
      view2.hdcMismatch,
    ]);
    expect(shown).toEqual([
      ['ครบ', 'PASS', false],
      ['ขาดเข็ม', 'FAIL', false],
      ['วันที่ซ้ำ', 'REVIEW', false],
      ['ผลขัดกัน', 'FAIL', true],
      ['ไม่มีคอลัมน์', 'NOT_EVALUABLE', false],
      ['เลขปิดบัง', 'PASS', false],
      ['ไม่มีพีไอดี', 'PASS', false],
      // The youngest child of 5yr is 48 months old, and no default rule is due later
      ...(ageGroup === '5yr' ? [] : [['เกิดปลายปี', 'PENDING', false]]),
      ['ปิดใช้งาน', 'PASS', false],
    ]);
  });

  it('show a missing dose in View 1', () => {
    const { ครบ: complete, ขาดเข็ม: missing } = judged(ageGroup);
    expect(complete!.view1.missingVaccines).toEqual([]);
    expect(missing!.view1.missingVaccines).toHaveLength(1);
  });

  it('are of the Age Group, and nothing about them is later than the Fiscal Year began', () => {
    const age = Number(ageGroup[0]);
    for (const { birth, fields } of syntheticChildren(ageGroup, 2570)) {
      expect(birth >= `${2026 - age}-10-01`, birth).toBe(true);
      expect(birth <= `${2027 - age}-09-30`, birth).toBe(true);
      const dates = Object.keys(fields).filter((field) => field.endsWith('_date'));
      expect(dates.filter((field) => fields[field]! >= FIRST_DAY)).toEqual([]);
    }
  });
});

it('one of them is no Active Record, and the Facilities are two', () => {
  const children = syntheticChildren('1yr', 2570);
  expect(children.filter((child) => !child.is_active).map((child) => child.fields.lname)).toEqual([
    'ปิดใช้งาน',
  ]);
  expect(new Set(children.map((child) => child.hoscode))).toEqual(new Set(['06422', '00002']));
});
