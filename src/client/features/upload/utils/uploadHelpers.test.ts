import { describe, expect, it } from 'vitest';
import { cleanData, parseDate } from './uploadHelpers';
import { parseHdcFile } from './parseHdcFile';

// Synthetic values only.
const base = {
  hoscode: '00588',
  cid: '0000000000001',
  name: 'ข้อมูล',
  lname: 'จำลอง',
  birth: '2025-01-01',
  bcg_date: '2025-01-01',
};
const json = (rows: unknown) =>
  new File([JSON.stringify(rows)], 'EPI-1YEAR.json', { type: 'application/json' });

describe('Issue #216 — parseDate never guesses the field order of a date string', () => {
  // The Product Owner chose option A: a day-first string is a wrong date format, never converted.
  it.each([
    ['01/05/2567'], // was stored as 2024-01-05 (month/day swapped)
    ['08-10-2567'], // was stored as 2024-08-10 (month/day swapped)
    ['25/05/2567'], // was emptied
    ['13/05/2567'], // was emptied
    ['01/05/2024'],
    ['5/1/2024'],
    ['5'], // was 2001-05-01
    ['2567'], // was 2024-01-01
    ['2024'],
    ['45413'], // an Excel serial number typed as text is not a date
    ['May 1, 2024'],
    ['2024/05/01'],
    ['20240501'],
    ['ไม่ทราบ'],
  ])('does not turn %j into a date', (value) => {
    expect(parseDate(value)).toBeNull();
  });

  it('gives a day of 12 or less and a day above 12 the same treatment', () => {
    expect(parseDate('01/05/2567')).toBe(parseDate('25/05/2567'));
  });

  it('keeps YYYY-MM-DD and converts a Buddhist year to Gregorian', () => {
    expect(parseDate('2024-05-01')).toBe('2024-05-01');
    expect(parseDate('2567-10-08')).toBe('2024-10-08');
    expect(parseDate('2399-12-31')).toBe('2399-12-31');
  });

  it('keeps Excel serial numbers', () => {
    expect(parseDate(45413)).toBe('2024-05-01');
    expect(parseDate(45658)).toBe('2025-01-01');
  });

  it('keeps Date cells, Buddhist year included, on the local calendar day', () => {
    expect(parseDate(new Date(2024, 4, 1))).toBe('2024-05-01');
    expect(parseDate(new Date(2567, 9, 8))).toBe('2024-10-08');
    expect(parseDate(new Date(NaN))).toBeNull();
  });

  it('keeps an ISO timestamp string on the local calendar day, as before', () => {
    const local = new Date('2024-05-01T05:00:00.000Z');
    const expected = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
    expect(parseDate('2024-05-01T05:00:00.000Z')).toBe(expected);
    expect(parseDate('2024-05-01T12:00:00+07:00')).toBe(parseDate('2024-05-01T05:00:00.000Z'));
  });

  it('keeps empty values empty', () => {
    expect(parseDate(null)).toBeNull();
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate('')).toBeNull();
  });
});

describe('Issue #216 — the import refuses a wrong date format instead of rewriting it', () => {
  it.each([['01/05/2567'], ['25/05/2567'], ['08-10-2567'], ['5'], ['2567']])(
    'cleanData refuses %j and names the column',
    (value) => {
      expect(() => cleanData([{ ...base, opv3_date: value }])).toThrow('วันที่ไม่ถูกต้อง: opv3_date');
      expect(() => cleanData([{ ...base, birth: value }])).toThrow('วันที่ไม่ถูกต้อง: birth');
    },
  );

  it('refuses the whole file for a day-first vaccine or birth date', async () => {
    await expect(parseHdcFile(json([{ ...base, bcg_date: '01/05/2567' }]), 1)).rejects.toThrow(
      'วันที่ไม่ถูกต้อง: bcg_date',
    );
    await expect(parseHdcFile(json([{ ...base, birth: '01/01/2568' }]), 1)).rejects.toThrow(
      'วันที่ไม่ถูกต้อง: birth',
    );
  });

  it('still imports the formats that already work', async () => {
    const { rows } = await parseHdcFile(
      json([{ ...base, birth: '2568-01-01', bcg_date: 45658 }]),
      1,
    );
    expect(rows[0]).toMatchObject({ birth: '2025-01-01', bcg_date: '2025-01-01' });
  });
});
