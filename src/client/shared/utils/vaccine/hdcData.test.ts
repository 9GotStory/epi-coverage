import { describe, expect, it } from 'vitest';
// ปักเขตเวลาให้การแปลง timestamp → วันปฏิทิน deterministic (ผู้ใช้งานจริงอยู่เขตเวลาไทย)
process.env.TZ = 'Asia/Bangkok';
import type { EpiRecord } from '../../types';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import { calendarDay } from '@shared/vaccine/calendarDay';
import { formatHdcDate, hdcValue } from '@shared/vaccine/hdcValue';
import { getHdcExportRows, getHdcVaccineRows } from './hdcData';

const record: EpiRecord = {
  hoscode: '00001',
  hosname: 'สถานบริการทดสอบ',
  pid: '0001',
  cid: '0000000000000',
  name: 'ข้อมูล',
  lname: 'ทดสอบ',
  birth: '2022-12-23',
  j11_date: '2024-01-23',
  j12_date: '2024-01-23',
  je3_date: null,
  result: 'ไม่ผ่าน',
  ai_analysis: 'ข้อความเก่า',
  ai_analyzed_at: '2025-01-01',
};

const rule = (
  ruleId: string,
  displayName: string,
  fields: string[],
  alternatives: string[] = [],
): VaccineRule => ({
  rule_id: ruleId,
  fiscal_year: 2569,
  age_group: '5yr',
  view_type: 1,
  vaccine_group: '',
  display_name: displayName,
  hdc_code: '',
  required_fields: fields,
  branch_alt_fields: alternatives,
  logic_type: alternatives.length ? 'BRANCH' : 'ALL',
  is_required_for_v2: true,
  is_active: true,
});

describe('HDC source data', () => {
  it('keeps duplicate dates in separate doses and retains empty alternatives', () => {
    const rows = getHdcVaccineRows(record);
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.field === 'j12_date')).toEqual({
      id: 'j12_date',
      inputFacility: '—',
      mappingNote: undefined,
      field: 'j12_date',
      name: 'LAJE เข็ม 2',
      date: '2024-01-23',
      facility: '—',
    });
    expect(rows.find((row) => row.field === 'je3_date')?.date).toBe('—');
    expect(rows.filter((row) => row.date === '2024-01-23')).toHaveLength(2);
  });

  it('preserves unusual source values and dates outside local rules', () => {
    const rows = getHdcVaccineRows({
      ...record,
      bcg_date: '2020-01-01',
      pcv1_date: 'ตรวจสอบต้นทาง',
      ipv1_date: '2024-01-23T00:00:00.000Z',
    });
    expect(rows.find((row) => row.field === 'bcg_date')?.date).toBe('2020-01-01');
    expect(rows.find((row) => row.field === 'pcv1_date')?.date).toBe('ตรวจสอบต้นทาง');
    expect(rows.find((row) => row.field === 'ipv1_date')?.date).toBe('2024-01-23T00:00:00.000Z');
  });

  it('includes new vaccine columns and their facility codes without a rule', () => {
    const rows = getHdcVaccineRows({
      ...record,
      future1_date: '2030-01-01',
      future1_hospcode: '00002',
    } as EpiRecord);
    expect(rows.find((row) => row.field === 'future1_date')).toEqual({
      id: 'future1_date',
      inputFacility: '—',
      mappingNote: undefined,
      field: 'future1_date',
      name: 'future1_date',
      date: '2030-01-01',
      facility: '00002',
    });
  });

  it('exports every source dose column across records with source results and leading zeros', () => {
    const exported = getHdcExportRows([
      record,
      { ...record, pcv4_date: '2026-01-01', bcg_hospcode: '00002' },
    ]);
    expect(exported[0]).toMatchObject({
      CID: '0000000000000',
      'ผลจาก HDC': 'ไม่ผ่าน',
      j12_date: '2024-01-23',
      je3_date: '—',
      pcv4_date: 'ไม่มีคอลัมน์ต้นทาง',
    });
    expect(exported[1]).toMatchObject({ pcv4_date: '2026-01-01', bcg_hospcode: '00002' });
    expect(exported[0]).not.toHaveProperty('ai_analysis');
    expect(record.j12_date).toBe('2024-01-23');
  });

  it('does not infer a result when HDC has no result', () => {
    expect(hdcValue(null)).toBe('—');
    expect(hdcValue('')).toBe('—');
    expect(hdcValue('ผ่านบางรายการ')).toBe('ผ่านบางรายการ');
    const rows = getHdcVaccineRows({
      ...record,
      j11_date: undefined,
      j12_date: '',
      je3_date: null,
    });
    expect(rows.find((row) => row.field === 'j11_date')?.date).toContain('ไม่มีคอลัมน์');
    expect(rows.filter((row) => row.field !== 'j11_date').every((row) => row.date === '—')).toBe(
      true,
    );
  });

  it('scopes history rows to rule fields with rule display names and notes', () => {
    const rules = [
      rule('r1', 'DTP เข็ม 5', ['dtp5_date']),
      rule('r2', 'JE ทางเลือก', ['je1_date'], ['je3_date']),
    ];
    const rec: EpiRecord = { ...record, dtp5_date: '2026-06-01', je1_date: '' } as EpiRecord;
    const rows = getHdcVaccineRows(rec, rules);
    expect(rows.map((row) => row.field)).toEqual(['dtp5_date', 'je1_date', 'je3_date']);
    expect(rows[0]).toMatchObject({ name: 'DTP เข็ม 5', date: '2026-06-01', id: 'r1-dtp5_date' });
    expect(rows[1]).toMatchObject({ name: 'JE ทางเลือก', date: '—' });
    const withNote = [rule('r1', 'DTP เข็ม 5', ['dtp5_date'], [])].map((r) => ({
      ...r,
      note: 'หมายเหตุกฎ',
    }));
    expect(getHdcVaccineRows(rec, withNote)[0].note).toBe('หมายเหตุกฎ');
  });

  it('scopes export columns to rule fields and flags missing source columns', () => {
    const rules = [rule('r1', 'DTP เข็ม 5', ['dtp5_date'])];
    const rec: EpiRecord = {
      ...record,
      dtp5_date: '2026-06-01',
      dtp5_hospcode: '00002',
    } as EpiRecord;
    const exported = getHdcExportRows([rec], rules)[0];
    expect(exported).toMatchObject({ dtp5_date: '2026-06-01', dtp5_hospcode: '00002' });
    expect(exported).not.toHaveProperty('j11_date');
    expect(exported).not.toHaveProperty('bcg_date');
  });
});

describe('HDC history date formatting', () => {
  it('displays the literal source day as DD-MM-YYYY without a timezone shift', () => {
    // 17:00Z คือเที่ยงคืนของ "วันถัดไป" ตามเวลาไทย — ต้องแสดงวันที่ตามเขตเวลาท้องถิ่น ไม่ตัดหน้า T
    expect(formatHdcDate('2023-10-03T17:00:00.000Z')).toBe('04-10-2023');
    expect(formatHdcDate('2023-10-03')).toBe('03-10-2023');
    expect(formatHdcDate('2023-10-03T23:30:00-07:00')).toBe('04-10-2023');
    expect(formatHdcDate(new Date('2023-10-03T17:00:00.000Z'))).toBe('04-10-2023');
    expect(formatHdcDate('2024-02-29')).toBe('29-02-2024');
  });
  it('regression: เที่ยงคืนไทยที่ GAS ส่งมาเป็น UTC ต้องคืนวันเดิม (เคสจริง dtp5_date 31 ต.ค. 2567)', () => {
    expect(calendarDay('2024-10-30T17:00:00.000Z')).toBe('2024-10-31');
    expect(calendarDay('2024-10-31')).toBe('2024-10-31');
    expect(calendarDay('')).toBeNull();
    expect(calendarDay('2023-02-29')).toBe('');
  });
  it('retains empty, unknown and invalid source values rather than inventing dates', () => {
    expect(formatHdcDate(null)).toBe('—');
    expect(formatHdcDate('')).toBe('—');
    expect(formatHdcDate('2023-02-29')).toBe('2023-02-29');
    expect(formatHdcDate('ไฟล์ไม่มีคอลัมน์')).toBe('ไฟล์ไม่มีคอลัมน์');
    expect(formatHdcDate('ตรวจสอบต้นทาง')).toBe('ตรวจสอบต้นทาง');
  });
  it('does not change the stored or exported source timestamp', () => {
    const source = { ...record, j12_date: '2023-10-03T17:00:00.000Z' };
    const row = getHdcVaccineRows(source).find((row) => row.field === 'j12_date')!;
    // 17:00Z = เที่ยงคืน 4 ต.ค. เวลาไทย → แสดง 04-10-2023
    expect(formatHdcDate(row.date)).toBe('04-10-2023');
    expect(source.j12_date).toBe('2023-10-03T17:00:00.000Z');
    expect(getHdcExportRows([source])[0]).toHaveProperty('j12_date', source.j12_date);
  });
});
