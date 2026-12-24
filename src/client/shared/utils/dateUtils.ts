import {
  calendarDay,
  fullMonthsBetween,
  thaiCalendarDay,
  thaiFiscalYear,
} from '@shared/vaccine/calendarDay';
import { isValid } from 'date-fns';

/** By the calendar day in Thailand, as the Worker reckons it, whatever the time zone of the browser. */
export function getCurrentFiscalYear(): number {
  return thaiFiscalYear(thaiCalendarDay(new Date()));
}

/**
 * Issue #267: the rule engine's count of full months, so the age and the result never disagree.
 * @param evaluationDay the Thai calendar day (`yyyy-MM-dd`) the caller also passes to the engine
 */
export function formatAgeStr(
  birth: Date | string | null | undefined,
  evaluationDay: string,
): string {
  const birthDay = calendarDay(birth);
  if (!birthDay) return '-';
  const totalMonths = fullMonthsBetween(birthDay, evaluationDay);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;

  if (years === 0) {
    return `${months} เดือน`;
  }

  return `${years} ปี ${months > 0 ? `${months} ด.` : ''}`.trim();
}

/** A calendar day, shown as that same day on any machine. A timestamp is shown as its Thai calendar day. */
export function formatDateStr(dateStr: Date | string | null | undefined): string {
  const day = calendarDay(dateStr);
  if (!day) return '-';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDateTimeStr(dateStr: Date | string | null | undefined): string {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  if (!isValid(date)) return '-';
  return (
    date.toLocaleString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' น.'
  );
}

/**
 * คำนวณช่วงวันเกิด (Cohort) ของเด็ก จากปีงบประมาณและไตรมาสที่เลือก
 * @param fiscalYear ปีงบประมาณ (พ.ศ.) เช่น 2567
 * @param quarter ไตรมาสที่รายงาน (1, 2, 3, 4)
 * @param targetAge อายุเด็ก (ค่าเริ่มต้นคือ 1 ปี)
 * @returns { start: Date, end: Date }
 */
export function getBirthDateRangeForQuarter(
  fiscalYear: number,
  quarter: number | 'all',
  targetAge: number = 1,
): { start: Date; end: Date } {
  // ปีงบประมาณ 2567 = ตุลาคม 2566 ถึง กันยายน 2567
  // เด็ก 1 ปี คือเด็กที่เกิดเมื่อ 1 ปีที่แล้ว, เด็ก 2 ปี เกิดเมื่อ 2 ปีที่แล้ว

  const calYearForQuarter1 = fiscalYear - 1 - 543; // ปีปฏิทินของไตรมาส 1 (ต.ค. - ธ.ค. ปีก่อนหน้า)
  const calYearForOtherQuarters = fiscalYear - 543; // ปีปฏิทินของไตรมาส 2,3,4 (ม.ค. - ก.ย. ปีปัจจุบัน)

  let startStr = '';
  let endStr = '';

  if (quarter === 'all') {
    // ตลอดทั้งปีงบประมาณ
    startStr = `${calYearForQuarter1 - targetAge}-10-01`;
    endStr = `${calYearForOtherQuarters - targetAge}-09-30`;
  } else if (quarter === 1) {
    // ตุลาคม - ธันวาคม
    startStr = `${calYearForQuarter1 - targetAge}-10-01`;
    endStr = `${calYearForQuarter1 - targetAge}-12-31`;
  } else if (quarter === 2) {
    // มกราคม - มีนาคม
    startStr = `${calYearForOtherQuarters - targetAge}-01-01`;
    endStr = `${calYearForOtherQuarters - targetAge}-03-31`;
  } else if (quarter === 3) {
    // เมษายน - มิถุนายน
    startStr = `${calYearForOtherQuarters - targetAge}-04-01`;
    endStr = `${calYearForOtherQuarters - targetAge}-06-30`;
  } else if (quarter === 4) {
    // กรกฎาคม - กันยายน
    startStr = `${calYearForOtherQuarters - targetAge}-07-01`;
    endStr = `${calYearForOtherQuarters - targetAge}-09-30`;
  }

  return {
    start: new Date(startStr),
    end: new Date(`${endStr}T23:59:59.999Z`),
  };
}
