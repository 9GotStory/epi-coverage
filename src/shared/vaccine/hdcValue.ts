import { calendarDay } from './calendarDay';

// Column labels only: no dose requirements or clinical evaluation.
export function vaccineFieldLabel(field: string): string {
  if (field === 'bcg_date') return 'BCG';
  if (field === 'j11_date') return 'LAJE เข็ม 1';
  if (field === 'j12_date') return 'LAJE เข็ม 2';
  const rota = field.match(/^rv([23])([123])_date$/);
  if (rota) return `Rota ชนิด ${rota[1]} เข็ม — เข็ม ${rota[2]}`;
  const dose = field.match(/^(hbv|dtp|hib|ipv|opv|mmr|pcv|je)(\d+)_date$/);
  if (dose?.[1]) return `${dose[1] === 'hib' ? 'Hib' : dose[1].toUpperCase()} เข็ม ${dose[2]}`;
  return field;
}

export function hdcValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return value instanceof Date ? value.toISOString() : String(value);
}

/** Display the source calendar day — timestamp ที่มี timezone ถูกแปลงเป็นวันตามเขตเวลาไทย (UTC+7) ก่อน */
export function formatHdcDate(value: unknown): string {
  const text = hdcValue(value).trim();
  if (text === '—') return text;
  const day = calendarDay(text);
  return day ? `${day.slice(8, 10)}-${day.slice(5, 7)}-${day.slice(0, 4)}` : text;
}
