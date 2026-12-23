import { hdcValue, vaccineFieldLabel } from '@shared/vaccine/hdcValue';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import { hasSourceColumn } from '@shared/vaccine/sourceColumns';
import type { EpiRecord } from '../../types';

export function getHdcVaccineRows(record: EpiRecord, rules?: VaccineRule[]) {
  const values = Object.fromEntries(Object.entries(record));
  const rows = rules
    ? rules.flatMap((rule) => {
        const fields = [
          ...new Set([...(rule.required_fields || []), ...(rule.branch_alt_fields || [])]),
        ];
        return fields.map((field) => ({
          field,
          name: rule.display_name || field,
          note: rule.note,
          id: `${rule.rule_id}-${field}`,
          ruleId: rule.rule_id as string | undefined,
        }));
      })
    : Object.keys(record)
        .filter((field) => field.endsWith('_date'))
        .map((field) => ({
          field,
          name: vaccineFieldLabel(field),
          note: undefined,
          id: field,
          ruleId: undefined,
        }));
  return rows.map((row) => ({
    ...row,
    date:
      row.field && hasSourceColumn(record, row.field)
        ? hdcValue(values[row.field])
        : 'ไฟล์ไม่มีคอลัมน์ / ยังไม่มีข้อมูลต้นทาง',
    facility: hdcValue(values[row.field.replace(/_date$/, '_hospcode')]),
    inputFacility: hdcValue(values[row.field.replace(/_date$/, '_input_hosp')]),
  }));
}

export function getHdcExportRows(records: EpiRecord[], rules?: VaccineRule[]) {
  const allowedDates = rules
    ? new Set(
        rules.flatMap((rule) => [
          ...(rule.required_fields || []),
          ...(rule.branch_alt_fields || []),
        ]),
      )
    : null;
  const fields = [
    ...new Set(
      records.flatMap((record) =>
        Object.keys(record).filter((field) => {
          if (field.startsWith('g_')) return !rules;
          if (!/_date$|_hospcode$|_input_hosp$/.test(field)) return false;
          return (
            !allowedDates || allowedDates.has(field.replace(/_hospcode$|_input_hosp$/, '_date'))
          );
        }),
      ),
    ),
  ];
  return records.map((record) => {
    const values = Object.fromEntries(Object.entries(record));
    return {
      รหัสสถานบริการ: record.hoscode,
      สถานบริการ: record.hosname,
      PID: record.pid,
      CID: record.cid,
      'ชื่อ-สกุล': `${record.name} ${record.lname}`,
      วันเกิด: hdcValue(record.birth),
      ที่อยู่: hdcValue(record.addr),
      รหัสหมู่บ้าน: hdcValue(record.check_vhid),
      ประเภทพื้นที่: hdcValue(record.check_typearea),
      สัญชาติ: hdcValue(record.nation),
      สถานะจำหน่าย: hdcValue(record.discharge),
      'ผลจาก HDC': hdcValue(record.result),
      ...Object.fromEntries(
        fields.map((field) => [
          field,
          hasSourceColumn(record, field) ? hdcValue(values[field]) : 'ไม่มีคอลัมน์ต้นทาง',
        ]),
      ),
    };
  });
}
