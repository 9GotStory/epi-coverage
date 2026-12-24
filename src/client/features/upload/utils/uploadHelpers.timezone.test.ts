/**
 * Issue #267: the upload screen shows the same ages on any machine, so every expectation here must hold under
 * every process time zone.
 *
 * All fixtures are synthetic. No real health data or identifiers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAgeString } from './uploadHelpers';

const originalTimeZone = process.env.TZ;

describe.each([
  ['Asia/Bangkok', -420],
  ['UTC', 0],
  ['America/New_York', 300],
  // East of Thailand, where midnight in the machine's time zone is still the day before in Thailand: a
  // date cell read as a Thai calendar day instead of in local time fails only here.
  ['Asia/Tokyo', -540],
])('under process time zone %s', (timeZone, offsetMinutes) => {
  beforeEach(() => {
    process.env.TZ = timeZone;
    expect(new Date('2025-12-10T00:00:00Z').getTimezoneOffset()).toBe(offsetMinutes);
  });
  afterEach(() => {
    vi.useRealTimers();
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
  });

  it.each([
    // Born 10 March: nine full months are reached at midnight in Thailand on 10 December.
    ['2025-03-10', '2025-12-09T23:30:00+07:00', '8 เดือน'],
    ['2025-03-10', '2025-12-10T00:30:00+07:00', '9 เดือน'],
    ['2025-03-10', '2025-12-10T06:59:00+07:00', '9 เดือน'],
    ['2025-03-10', '2025-12-10T07:01:00+07:00', '9 เดือน'],
    // Month ends, counted as the rule engine counts them.
    ['2025-03-31', '2026-04-30T12:00:00+07:00', '1 ปี'],
    ['2025-01-29', '2025-02-28T12:00:00+07:00', '1 เดือน'],
    ['2024-01-15', '2025-03-20T12:00:00+07:00', '1 ปี 2 เดือน'],
    ['2025-12-11', '2025-12-10T12:00:00+07:00', '0 เดือน'], // not born yet
    ['', '2025-12-10T12:00:00+07:00', ''],
    ['ไม่ทราบ', '2025-12-10T12:00:00+07:00', ''],
  ])('shows the age of a child born %j at %s as %j', (birth, now, age) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    expect(getAgeString(birth)).toBe(age);
  });
});
