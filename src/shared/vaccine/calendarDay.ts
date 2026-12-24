/** เขตเวลาไทยถาวร (UTC+7) — ข้อมูล EPI เป็นข้อมูลไทย วันปฏิทินต้องไม่ขึ้นกับเขตเวลาผู้ใช้ (Issue #80) */
const THAI_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

/** วันปฏิทินไทย (yyyy-MM-dd) ของ instant — เลื่อนเป็น UTC+7 แล้วอ่านตาม UTC จึง deterministic ทุก viewer */
export const thaiCalendarDay = (instant: Date): string =>
  new Date(instant.getTime() + THAI_UTC_OFFSET_MS).toISOString().slice(0, 10);

/** ปีงบประมาณ (พ.ศ.) ของวันปฏิทิน `yyyy-MM-dd` — เริ่ม 1 ตุลาคม */
export const thaiFiscalYear = (day: string): number =>
  Number(day.slice(0, 4)) + 543 + (Number(day.slice(5, 7)) >= 10 ? 1 : 0);

/** วันที่ล้วน หรือ timestamp แบบ ISO ที่อาจมี Z/offset ต่อท้าย */
const DAY_OR_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * วันปฏิทิน yyyy-MM-dd — ผลไม่ขึ้นกับเขตเวลาของเครื่องที่รัน:
 * 1. วันที่ล้วน "2024-10-31" → ใช้ตรง ๆ ตาม literal
 * 2. Timestamp ที่มี timezone (เช่น "2024-10-30T17:00:00.000Z" ที่ GAS สร้างจากเที่ยงคืนไทย)
 *    → แปลงเป็นวันตามเขตเวลาไทย (UTC+7) เสมอ ไม่ใช่เขตเวลาท้องถิ่นของผู้ใช้
 *    และไม่ตัดข้อความหน้า T ตรง ๆ (วันจะเลื่อนหลัง 1 วัน)
 * 3. Timestamp ที่ไม่มี timezone → อ่านเป็นเวลาไทย (แบบเดียวกับที่ GAS อ่านใน Asia/Bangkok)
 * คืนค่า: null = ไม่มีค่า/ขีด, '' = รูปแบบไม่ถูกต้อง, ไม่งั้นคืน "yyyy-MM-dd"
 */
export function calendarDay(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : thaiCalendarDay(value);
  const text = String(value ?? '').trim();
  if (!text || text === '-' || text === '—') return null;
  const match = DAY_OR_TIMESTAMP.exec(text);
  if (!match) return '';
  const [, day, offset] = match;
  if (text !== day) {
    const parsed = new Date(offset ? text : `${text}+07:00`);
    return Number.isNaN(parsed.getTime()) ? '' : thaiCalendarDay(parsed);
  }
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day ? '' : day;
}

type DayParts = [year: number, month: number, date: number];

/**
 * จำนวนเดือนเต็มจาก birthDay ถึง day (วันปฏิทิน yyyy-MM-dd ทั้งคู่) ก่อนเกิดคืน 0
 * คำนวณจากตัวเลขวันปฏิทินล้วน ไม่ผ่านเขตเวลา และปัดสิ้นเดือนแบบ differenceInMonths ของ date-fns ที่ใช้เดิม:
 * วันที่ 28/29 ก.พ. นับเดือนเต็มเสมอ และวันสิ้นเดือนนับเต็มเมื่อห่างกันหนึ่งเดือนปฏิทิน (31 ส.ค. → 30 ก.ย.)
 */
export function fullMonthsBetween(birthDay: string, day: string): number {
  const [birthYear, birthMonth, birthDate] = birthDay.split('-').map(Number) as DayParts;
  const [year, month, date] = day.split('-').map(Number) as DayParts;
  const months = (year - birthYear) * 12 + (month - birthMonth);
  if (months < 1) return 0;
  const isMonthEnd = date === new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastMonthIsFull =
    date >= birthDate || (month === 2 && date >= 28) || (months === 1 && isMonthEnd);
  return lastMonthIsFull ? months : months - 1;
}
