/**
 * Issue #267: a file imports the same calendar days, and the upload screen shows the same ages, on any
 * machine. Issue #247 moves file reading to the Worker, which runs in UTC, so every expectation here must
 * hold under every process time zone.
 *
 * All fixtures are synthetic. No real health data or identifiers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { utils, write } from 'xlsx';
import { parseHdcFile } from './parseHdcFile';
import { getAgeString, parseDate } from './uploadHelpers';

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
    ['2023-10-03T17:00:00.000Z', '2023-10-04'], // midnight in Thailand
    ['2023-10-03T16:59:59.999Z', '2023-10-03'],
    ['2023-10-03T20:00:00-05:00', '2023-10-04'],
    ['2023-10-03T00:00:00', '2023-10-03'], // no time zone: Thai time
    ['2023-10-03T20:00:00', '2023-10-03'],
  ])('imports the timestamp %s as the Thai calendar day %s', (timestamp, day) => {
    expect(parseDate(timestamp)).toBe(day);
  });

  it.each([
    ['2567-02-29T00:00:00', '2024-02-29'], // 2567 is not a leap year, 2024 is
    ['2567-02-28T17:00:00.000Z', '2024-02-29'],
    ['2566-12-31T17:00:00.000Z', '2024-01-01'],
    ['2567-10-08T12:00:00+07:00', '2024-10-08'],
  ])('converts the Buddhist Era year of %s before working out the day', (timestamp, day) => {
    expect(parseDate(timestamp)).toBe(day);
  });

  it('refuses a timestamp with an impossible month or hour', () => {
    expect(parseDate('2023-13-03T00:00:00')).toBeNull();
    expect(parseDate('2023-10-03T25:00:00')).toBeNull();
  });

  it('imports an Excel date cell, a serial number and plain text as the day they show', async () => {
    const sheet = utils.aoa_to_sheet([
      ['hoscode', 'cid', 'name', 'lname', 'birth', 'bcg_date', 'hbv1_date'],
      ['00588', '0000000000001', 'ข้อมูล', 'จำลอง', 45202, 45202, '2566-10-03'],
    ]);
    sheet.E2.z = 'yyyy-mm-dd'; // the number format makes E2 a date cell; F2 stays a plain number
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, 'HDC');
    const file = new File([write(book, { type: 'array', bookType: 'xlsx' })], 'test.xlsx');

    const { rows } = await parseHdcFile(file, 1);
    expect(rows[0]).toMatchObject({
      birth: '2023-10-03',
      bcg_date: '2023-10-03',
      hbv1_date: '2023-10-03',
    });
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
