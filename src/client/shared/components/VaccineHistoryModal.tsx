import type { EpiRecord } from '../types';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import { getAgeInMonths } from '@shared/vaccine/ruleEngine';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { AlertTriangle } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { getHdcVaccineRows } from '../utils/vaccine/hdcData';
import { calendarDay } from '@shared/vaccine/calendarDay';
import { formatHdcDate, hdcValue } from '@shared/vaccine/hdcValue';
import { formatDateStr } from '../utils/dateUtils';
import { inapplicableReason } from '@shared/vaccine/birthWindow';
import { dateWarningNote, type DateWarning } from '@shared/vaccine/dateWarnings';
import type { InapplicableRule } from '../types';

interface VaccineHistoryModalProps {
  rules?: VaccineRule[];
  caption?: string;
  /** Issue #130: ข้อสังเกตวันที่แบบมีโครงสร้าง — แถวของคอลัมน์ที่ข้อสังเกตอ้างถึงจะถูกเน้นพร้อมหมายเหตุ */
  warnings?: DateWarning[];
  warningsStatus?: string;
  /** แสดงหัวข้อ "ผลจาก HDC" — เฉพาะมุมมองที่ 2 (ข้อมูลนี้เป็นของมุมมองที่ 2 ไม่เกี่ยวกับการประเมินรายชนิด) */
  showHdcResult?: boolean;
  /** Issue #102: ผลตามกฎ View 2 ของเด็กรายนี้ แสดงคู่กับ "ผลจาก HDC" พร้อมป้ายเมื่อขัดกัน (CONTEXT.md §43) */
  ruleResult?: { label: string; hdcMismatch: boolean };
  /** Issue #121: Inapplicable Rules ของเด็กรายนี้จากผลประเมินของ engine (แสดงพร้อมเหตุผล) */
  inapplicableRules?: InapplicableRule[];
  isOpen: boolean;
  onClose: () => void;
  record: EpiRecord | null;
}

export const HDC_MISMATCH_LABEL = 'ผลไม่ตรงกับ HDC';

const MISSING_COLUMN_TEXT = 'ไฟล์ไม่มีคอลัมน์ / ยังไม่มีข้อมูลต้นทาง';

/** tooltip ประกอบเซลล์วันที่: อายุ ณ วันฉีด สำหรับวันที่ปกติ หรือคำอธิบายความหมายของค่าพิเศษ */
function dateCellTooltip(record: EpiRecord, value: string): string | undefined {
  if (value === MISSING_COLUMN_TEXT) {
    return 'ไฟล์ HDC ที่นำเข้าไม่มีคอลัมน์นี้ใน header (schema รองรับ แต่ไฟล์ต้นทางไม่มี) — รายการนี้จะแสดง "ข้อมูลไม่พอประเมิน" และไม่นับเป็นขาดวัคซีน';
  }
  if (!value || value === '—') {
    return 'เซลล์ว่างในไฟล์ที่นำเข้า — คอลัมน์นี้มีอยู่ในไฟล์ แต่ไม่มีวันที่บันทึกสำหรับรายนี้';
  }
  const day = calendarDay(value);
  if (!day) return undefined;
  const months = getAgeInMonths(record.birth, new Date(`${day}T00:00:00`));
  if (months === 999 || Number.isNaN(months)) return undefined;
  return months === 0 ? 'ฉีดเมื่อแรกเกิด (0 เดือน)' : `ฉีดเมื่ออายุประมาณ ${months} เดือน`;
}

export function VaccineHistoryModal({
  isOpen,
  onClose,
  record,
  warnings,
  warningsStatus,
  rules,
  caption,
  inapplicableRules = [],
  showHdcResult = true,
  ruleResult,
}: VaccineHistoryModalProps) {
  if (!record) return null;
  const rows = getHdcVaccineRows(record, rules);
  const dateWarnings = warnings ?? [];
  const inapplicableById = new Map(
    inapplicableRules.map((rule) => [rule.rule_id, inapplicableReason(rule)]),
  );
  const reasonOf = (ruleId: string | undefined) =>
    ruleId === undefined ? undefined : inapplicableById.get(ruleId);
  // คอลัมน์คู่ที่ไม่มีแถว (View 1 แสดงเฉพาะคอลัมน์ของกลุ่มอายุ) ไม่เพิ่มแถว ข้อความเต็มอยู่ในกล่องด้านบน
  const notesOf = (field: string) =>
    dateWarnings
      .filter((warning) => warning.fields.includes(field))
      .map((warning) => dateWarningNote(warning, field));

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>ประวัติการรับวัคซีน</DialogTitle>
          <DialogDescription>{caption ?? 'ข้อมูลจาก HDC ที่นำเข้า แสดงทุกเข็ม'}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-zinc-500">ชื่อ-สกุล</dt>
            <dd>
              {record.name} {record.lname}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-500">CID</dt>
            <dd>{record.cid}</dd>
          </div>
          <div>
            <dt className="text-zinc-500">วันเกิด</dt>
            <dd>{formatDateStr(record.birth)}</dd>
          </div>
          {showHdcResult && ruleResult && (
            <div>
              <dt className="text-zinc-500">ผลตามกฎ</dt>
              <dd>
                {ruleResult.label}
                {ruleResult.hdcMismatch && (
                  <span className="ml-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium bg-amber-100 text-amber-800">
                    {HDC_MISMATCH_LABEL}
                  </span>
                )}
              </dd>
            </div>
          )}
          {showHdcResult && (
            <div>
              <dt className="text-zinc-500">ผลจาก HDC</dt>
              <dd className="whitespace-pre-wrap">{hdcValue(record.result)}</dd>
            </div>
          )}
          <div>
            <dt className="text-muted-foreground">ที่อยู่</dt>
            <dd>{hdcValue(record.addr)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">ประเภทพื้นที่</dt>
            <dd>{hdcValue(record.check_typearea)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">รหัสหมู่บ้าน</dt>
            <dd>{hdcValue(record.check_vhid)}</dd>
          </div>
        </dl>
        <p className="text-sm text-zinc-500">
          {rows.length} รายการ · — หมายถึงไม่มีค่าในข้อมูลที่โหลดมา · ชี้เมาส์ที่แต่ละเซลล์เพื่อดูรายละเอียดเพิ่มเติม
        </p>
        {warningsStatus && (
          <p role="status" className="text-sm text-zinc-500">
            {warningsStatus}
          </p>
        )}
        {dateWarnings.length > 0 && (
          <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-sm space-y-2">
            <p className="font-semibold text-amber-900 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
              ข้อสังเกตข้อมูลวันที่ — โปรดตรวจสอบต้นทาง
            </p>
            <p className="text-amber-700">
              ข้อสังเกตวันที่ไม่นับเป็นวัคซีนขาด เกณฑ์ที่มีวันที่ครบแต่มีข้อสังเกตแสดงผล "ตรวจสอบประวัติ"
              และไม่นำมาคำนวณร้อยละจนกว่าจะแก้ข้อมูลต้นทาง
            </p>
            <ul className="list-disc pl-5 text-amber-800 marker:text-amber-500">
              {dateWarnings.map((warning) => (
                <li key={warning.message}>{warning.message}</li>
              ))}
            </ul>
          </div>
        )}
        {!rules && inapplicableRules.length > 0 && (
          <div className="border rounded-lg p-3 text-sm space-y-1">
            <p className="font-semibold">เกณฑ์ที่ไม่ใช้กับเด็กรายนี้ (ตามช่วงวันเกิด)</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {inapplicableRules.map((rule) => (
                <li key={rule.rule_id}>
                  {rule.display_name}: {inapplicableReason(rule)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>รายการวัคซีน</TableHead>
              <TableHead>วันที่จาก HDC</TableHead>
              <TableHead>รหัสสถานบริการที่ฉีด</TableHead>
              <TableHead>รหัสหน่วยบันทึก (input_hosp)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const notes = notesOf(row.field);
              return (
                <TableRow
                  key={row.id}
                  className={notes.length > 0 ? 'bg-amber-50 hover:bg-amber-100/70' : undefined}
                >
                  <TableCell>
                    <div>{row.name}</div>
                    <div className="text-xs text-zinc-500" title="ชื่อคอลัมน์ในไฟล์ HDC ที่นำเข้า">
                      {row.field}
                    </div>
                    {reasonOf(row.ruleId) && (
                      <div className="text-sm font-medium">{reasonOf(row.ruleId)}</div>
                    )}
                    {row.note && <div className="text-sm text-muted-foreground">{row.note}</div>}
                    {notes.map((note) => (
                      <div key={note} className="text-sm text-amber-800 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        {note}
                      </div>
                    ))}
                  </TableCell>
                  <TableCell
                    className="whitespace-pre-wrap"
                    title={dateCellTooltip(record, row.date)}
                  >
                    {formatHdcDate(row.date)}
                  </TableCell>
                  <TableCell
                    title={row.facility === '—' ? 'ไม่มีค่ารหัสสถานบริการในไฟล์ที่นำเข้า' : undefined}
                  >
                    {row.facility}
                  </TableCell>
                  <TableCell
                    title={row.inputFacility === '—' ? 'ไม่มีค่ารหัสหน่วยบันทึกในไฟล์ที่นำเข้า' : undefined}
                  >
                    {row.inputFacility}
                  </TableCell>
                </TableRow>
              );
            })}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-center py-8">
                  ไม่พบคอลัมน์วัคซีนในข้อมูลที่โหลดมา
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </DialogContent>
    </Dialog>
  );
}
