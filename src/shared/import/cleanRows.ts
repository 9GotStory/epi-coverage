import { calendarDay } from '../vaccine/calendarDay';
import { z } from '../zod';

/** Why a file cannot be imported, for the person who chose it. It never quotes what is in the file. */
export class HdcFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HdcFileError';
  }
}

/**
 * บางแหล่งข้อมูลส่งวันที่เป็น พ.ศ. (เช่น "2567-10-08") — ระบบเก็บ ค.ศ. ทั้งหมด
 * ปี >= 2400 ถือว่าเป็น พ.ศ. ให้แปลงเป็น ค.ศ. (ลบ 543)
 * ก่อนแก้จุดนี้: วันเกิด พ.ศ. จะทำให้การเทียบ string กับวัคซีน ค.ศ. พัง (ฟ้อง "ก่อนวันเกิด")
 * และเด็กหายจากการกรองโคฮอร์ตรายไตรมาสโดยเงียบ
 */
const toGregorianYear = (year: number): number => (year >= 2400 ? year - 543 : year);

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

export const parseDate = (val: unknown): string | null => {
  if (!val) return null;
  if (typeof val === 'string' && val.match(/^\d{4}-\d{2}-\d{2}$/)) {
    const year = toGregorianYear(parseInt(val.slice(0, 4), 10));
    return `${year}${val.slice(4)}`;
  }

  // If it's a serial number from Excel
  if (typeof val === 'number') {
    // Excel dates are days since Dec 30, 1899
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    // When using UTC offsets, we should just extract UTC date because the math above produces UTC time
    if (!isNaN(d.getTime())) {
      const year = d.getUTCFullYear(); // serial เป็น ค.ศ. อยู่แล้ว
      const month = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
  }

  // Issue #267: a timestamp is its Thai calendar day on any machine. The year becomes Gregorian first,
  // because 29 February exists in 2024 but not in 2567. Issue #216: no string outside this format is
  // read as a date, so "01/05/2567" is never guessed to be month/day/year.
  if (typeof val === 'string' && ISO_TIMESTAMP.test(val)) {
    const year = toGregorianYear(parseInt(val.slice(0, 4), 10));
    return calendarDay(`${year}${val.slice(4)}`) || null;
  }

  // SheetJS (cellDates) returns a date cell as midnight in the machine's time zone, so read it in local time.
  if (val instanceof Date && !isNaN(val.getTime())) {
    const year = toGregorianYear(val.getFullYear());
    const month = String(val.getMonth() + 1).padStart(2, '0');
    const day = String(val.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // แปลงไม่ได้ = รูปแบบวันที่ผิด (null) — cleanData ปฏิเสธไฟล์ ไม่เดาลำดับวัน/เดือน และไม่เก็บ string ขยะ
  return null;
};

/** The name under which a column is stored; HDC files spell a few of them in more than one way. */
export function canonicalColumn(name: string): string {
  const field = name.trim().toLowerCase();
  if (field === 'hosp' || field === 'hospcode') return 'hoscode';
  return field === 'heck_typearea' ? 'check_typearea' : field;
}

export const cleanData = (data: Record<string, unknown>[]): Record<string, unknown>[] => {
  return data.map((row) => {
    const cleanRow: Record<string, unknown> = {};
    Object.keys(row).forEach((key) => {
      let val = row[key];
      if (typeof val === 'string') val = val.trim();
      if (val === '<NA>' || val === 'NA' || val === '' || val === undefined) {
        val = null;
      }

      // Force string and pad for specific columns
      const normalizedKey = canonicalColumn(key);

      if (
        val !== null &&
        ([
          'hoscode',
          'pid',
          'cid',
          'check_vhid',
          'addr',
          'check_typearea',
          'nation',
          'discharge',
        ].includes(normalizedKey) ||
          normalizedKey.endsWith('_hospcode') ||
          normalizedKey.endsWith('_input_hosp'))
      ) {
        let text = String(val).trim();

        // Preserve leading zeros in case Excel parsed them as pure numbers
        if (
          (normalizedKey === 'hoscode' ||
            normalizedKey.endsWith('_hospcode') ||
            normalizedKey.endsWith('_input_hosp')) &&
          /^\d+$/.test(text)
        ) {
          text = text.padStart(5, '0');
        } else if (normalizedKey === 'cid') {
          text = text.padStart(13, '0');
        }
        val = text;
      }

      // Parse dates
      if (val !== null && (normalizedKey.endsWith('_date') || normalizedKey === 'birth')) {
        const parsed = parseDate(val);
        if (parsed === null) throw new HdcFileError(`วันที่ไม่ถูกต้อง: ${normalizedKey}`);
        val = parsed;
      }

      cleanRow[normalizedKey] = val;
    });
    return cleanRow;
  });
};

const requiredText = (pattern: RegExp, message: string) =>
  z.string(message).regex(pattern, message);

export const uploadRowSchema = z
  .object({
    hoscode: requiredText(/^\d{5}$/, 'ต้องมีรหัสสถานบริการ 5 หลัก'),
    cid: requiredText(/^[\d*]{13}$/, 'CID ต้องมี 13 ตำแหน่ง (รองรับ * จาก HDC)'),
    name: requiredText(/./, 'ต้องมีชื่อ'),
    lname: requiredText(/./, 'ต้องมีนามสกุล'),
    birth: requiredText(/^\d{4}-\d{2}-\d{2}$/, 'ต้องมีวันเกิดในรูปแบบ YYYY-MM-DD'),
  })
  .passthrough(); // Allow other columns
