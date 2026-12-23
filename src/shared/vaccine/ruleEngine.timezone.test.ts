/**
 * Issue #238: the engine gives the same result on any machine. A Worker runs in UTC and a browser in
 * Thailand in UTC+7, so every expectation here must hold under every process time zone. New York is west
 * of UTC, where reading a calendar day in the machine's time zone would land on the day before.
 *
 * All fixtures are synthetic. No real health data or identifiers.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { thaiCalendarDay } from './calendarDay';
import { evaluateDynamicV1, evaluateDynamicV2, getAgeInMonths } from './ruleEngine';
import type { VaccineRule } from './ruleEngine';
import type { EpiRecord } from './types';

const originalTimeZone = process.env.TZ;
afterAll(() => {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
});

const rule = (view_type: 1 | 2): VaccineRule => ({
  rule_id: `mmr1-v${view_type}`,
  fiscal_year: 2569,
  age_group: '1yr',
  view_type,
  vaccine_group: 'MMR',
  display_name: 'MMR1',
  hdc_code: '',
  required_fields: ['mmr1_date'],
  logic_type: 'ALL',
  is_required_for_v2: true,
  is_active: true,
  target_age_months: 9,
});

const child = (birth: string, mmr1_date = ''): EpiRecord => ({
  hoscode: '00001',
  hosname: 'สถานบริการทดสอบ',
  pid: '0001',
  cid: '0000000000000',
  name: 'ข้อมูล',
  lname: 'ทดสอบ',
  birth,
  mmr1_date,
});

describe.each([
  ['Asia/Bangkok', -420],
  ['UTC', 0],
  ['America/New_York', 300],
])('the engine under process time zone %s', (timeZone, offsetMinutes) => {
  const inTimeZone = <T>(run: () => T): T => {
    process.env.TZ = timeZone;
    expect(new Date('2025-12-10T00:00:00Z').getTimezoneOffset()).toBe(offsetMinutes);
    return run();
  };
  const evaluate = (birth: string, evaluationDay: string) =>
    inTimeZone(() => ({
      v1: evaluateDynamicV1(child(birth), [rule(1)], evaluationDay),
      v2: evaluateDynamicV2(child(birth), [rule(2)], evaluationDay),
    }));

  it('keeps a rule pending until the Thai calendar day the child reaches the Target Age', () => {
    const dayBefore = evaluate('2025-03-10', '2025-12-09');
    expect(dayBefore.v1).toMatchObject({ pendingVaccines: ['MMR1'], missingVaccines: [] });
    expect(dayBefore.v2).toMatchObject({ status: 'PENDING', missingVaccines: [] });

    const onTheDay = evaluate('2025-03-10', '2025-12-10');
    expect(onTheDay.v1).toMatchObject({ pendingVaccines: [], missingVaccines: ['MMR1'] });
    expect(onTheDay.v2).toMatchObject({ status: 'FAIL', missingVaccines: ['MMR1'] });
  });

  it('evaluates an instant within seven hours of midnight on its Thai calendar day', () => {
    // 01:30 on 10 December in Thailand is still 18:30 on 9 December in UTC.
    const afterThaiMidnight = inTimeZone(() => thaiCalendarDay(new Date('2025-12-09T18:30:00Z')));
    expect(evaluate('2025-03-10', afterThaiMidnight).v2.status).toBe('FAIL');

    // 23:30 on 9 December in Thailand.
    const beforeThaiMidnight = inTimeZone(() => thaiCalendarDay(new Date('2025-12-09T16:30:00Z')));
    expect(evaluate('2025-03-10', beforeThaiMidnight).v2.status).toBe('PENDING');
  });

  it('reads timestamp birth and dose dates as Thai calendar days', () => {
    // Midnight on 10 March in Thailand, so the Target Age is still reached on 10 December.
    const birth = '2025-03-09T17:00:00.000Z';
    expect(evaluate(birth, '2025-12-09').v2.status).toBe('PENDING');
    expect(evaluate(birth, '2025-12-10').v2.status).toBe('FAIL');

    const statusWithDose = (dose: string) =>
      inTimeZone(
        () => evaluateDynamicV2(child('2025-03-10', dose), [rule(2)], '2025-12-10').status,
      );
    // On the birth date, which this rule does not allow, and on the day after it.
    expect(statusWithDose('2025-03-09T17:00:00.000Z')).toBe('REVIEW');
    expect(statusWithDose('2025-03-10T23:30:00')).toBe('REVIEW');
    expect(statusWithDose('2025-03-10T17:00:00.000Z')).toBe('PASS');
    expect(statusWithDose('2025-03-11T00:30:00')).toBe('PASS');
  });

  it('counts full months as before at the end of a month', () => {
    const age = (birth: string, day: string) => inTimeZone(() => getAgeInMonths(birth, day));
    expect(age('2025-01-31', '2025-09-30')).toBe(7);
    expect(age('2025-01-31', '2025-10-31')).toBe(9);
    expect(age('2025-08-31', '2025-09-30')).toBe(1);
    expect(age('2024-12-31', '2025-02-28')).toBe(2);
    expect(age('2024-02-29', '2025-02-28')).toBe(12);
    expect(age('2025-03-10', '2025-03-01')).toBe(0);
  });

  it('refuses an evaluation date that is not a calendar day', () => {
    for (const notADay of ['', '2025-02-30', '2025-12-09T18:30:00Z', '09/12/2568'])
      expect(() => evaluate('2025-03-10', notADay)).toThrow(RangeError);
  });
});
