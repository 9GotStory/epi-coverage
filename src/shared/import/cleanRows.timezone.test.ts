/**
 * Issue #267: a file imports the same calendar days on any machine. The Worker, which runs in UTC, and the
 * browser both read it (Issue #247), so every expectation here must hold under every process time zone.
 *
 * All fixtures are synthetic. No real health data or identifiers.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { parseHdcFile } from './parseHdcFile';
import { parseDate } from './cleanRows';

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
});
