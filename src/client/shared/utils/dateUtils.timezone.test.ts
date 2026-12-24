/**
 * Issue #267: the ages and calendar days on screen are the same on any machine, and an age never
 * disagrees with the rule engine. New York is west of UTC, where reading a calendar day in the machine's
 * time zone lands on the day before.
 *
 * All fixtures are synthetic. No real health data or identifiers.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { formatAgeStr, formatDateStr } from './dateUtils';

const originalTimeZone = process.env.TZ;

describe.each([
  ['Asia/Bangkok', -420],
  ['UTC', 0],
  ['America/New_York', 300],
])('under process time zone %s', (timeZone, offsetMinutes) => {
  beforeEach(() => {
    process.env.TZ = timeZone;
    expect(new Date('2025-12-10T00:00:00Z').getTimezoneOffset()).toBe(offsetMinutes);
  });
  afterEach(() => {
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
    ['2024-01-15', '2025-03-20T12:00:00+07:00', '1 ปี 2 ด.'],
    ['2025-03-09T17:00:00.000Z', '2025-12-09T23:30:00+07:00', '8 เดือน'], // 10 March in Thailand
    ['2025-12-11', '2025-12-10T12:00:00+07:00', '0 เดือน'], // not born yet
    ['', '2025-12-10T12:00:00+07:00', '-'],
    ['ไม่ทราบ', '2025-12-10T12:00:00+07:00', '-'],
  ])('shows the age of a child born %j at %s as %j', (birth, now, age) => {
    expect(formatAgeStr(birth, thaiCalendarDay(new Date(now)))).toBe(age);
  });

  it.each([
    ['2025-03-10', '10 มี.ค. 2568'],
    ['2025-01-01', '1 ม.ค. 2568'],
    ['2025-03-09T17:00:00.000Z', '10 มี.ค. 2568'], // midnight in Thailand
    ['', '-'],
    [null, '-'],
    ['ไม่ทราบ', '-'],
  ])('shows the calendar day %j as %j', (value, text) => {
    expect(formatDateStr(value)).toBe(text);
  });
});
