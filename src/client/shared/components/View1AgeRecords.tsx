import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { EpiRecord } from '../types';
import type { EpiAge } from '@shared/vaccine/hdcSourceFields';
import type { View1AgeProps } from '../types/hdc';
import { useVaccineRules } from '../hooks/useVaccineRules';
import { isOutPlanRule, sortRulesForDisplay } from '@shared/vaccine/rulePresentation';
import { evaluateDynamicV1 } from '@shared/vaccine/ruleEngine';
import { getRecordDateWarningDetails } from '@shared/vaccine/dateWarnings';
import { getHdcExportRows, getHdcVaccineRows } from '../utils/vaccine/hdcData';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { hdcValue } from '@shared/vaccine/hdcValue';
import { formatDateStr, formatDateTimeStr, getBirthDateRangeForQuarter } from '../utils/dateUtils';
import { exportToExcel, exportToPdf } from '../exportUtils';
import { EpiDataTable } from './EpiDataTable';
import { VaccineHistoryModal } from './VaccineHistoryModal';
import { VaccineRulesGuide } from './VaccineRulesGuide';
import { Button } from './ui/button';

const STATUS_COMPLETE = 'ครบ';
const STATUS_INCOMPLETE = 'ไม่ครบ';
// Issue #102: วันที่ครบแต่มีคำเตือนวันที่ — งานตรวจข้อมูลต้นทาง ไม่ใช่เข็มขาด
const STATUS_REVIEW = 'ตรวจสอบประวัติ';
const STATUS_PENDING = 'ยังไม่ถึงเกณฑ์';
const STATUS_UNKNOWN = 'ข้อมูลไม่พอประเมิน';
const STATUS_OPTIONS = [
  STATUS_COMPLETE,
  STATUS_INCOMPLETE,
  STATUS_REVIEW,
  STATUS_PENDING,
  STATUS_UNKNOWN,
];
const BADGE_CLASSES: Record<string, string> = {
  [STATUS_COMPLETE]: 'bg-emerald-100 text-emerald-800',
  [STATUS_REVIEW]: 'bg-amber-100 text-amber-800',
};

export function View1AgeRecords({
  age,
  fiscalYear,
  quarter,
  data,
  isLoading,
  error,
  asOfDate,
}: View1AgeProps & { age: EpiAge }) {
  const {
    rules,
    isLoading: rulesLoading,
    error: rulesError,
  } = useVaccineRules(fiscalYear, `${age}yr`);
  const ageRules = useMemo(
    () => sortRulesForDisplay(rules.filter((rule) => rule.view_type === 1 && rule.is_active)),
    [rules],
  );
  const [facility, setFacility] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<EpiRecord | null>(null);
  // Issue #238: วันปฏิทินไทยวันเดียวกันสำหรับรายชื่อ ตัวกรอง ไฟล์ส่งออก และประวัติ
  const evaluationDay = thaiCalendarDay(new Date());
  const processed = useMemo(() => {
    const { start, end } = getBirthDateRangeForQuarter(fiscalYear, quarter, age);
    return data
      .filter((record) => {
        const birth = new Date(record.birth);
        return birth >= start && birth <= end;
      })
      .map((record) => {
        const evaluation = evaluateDynamicV1(record, rules, evaluationDay);
        // Issue #130: ตรวจเฉพาะกฎของกลุ่มอายุ แต่ตั้งชื่อเข็มจากกฎทั้งหมด ให้ตรงกับ View 2 และ Rules Engine
        const dateWarningDetails = getRecordDateWarningDetails(record, ageRules, rules);
        const warnings = dateWarningDetails.map((warning) => warning.message);
        const unknown =
          rulesLoading || rulesError || !rules.length || !!evaluation.unknownVaccines?.length;
        // สถานะเต็ม (ใช้กับ filter + tooltip): unknown > missing > ตรวจสอบประวัติ (#102) > pending > ครบ
        // (คำเตือนวันที่ เช่น ลงวันที่ตรงวันเกิด → rule นั้นไม่ผ่านแต่ไม่ขาด จึงเป็น ตรวจสอบประวัติ ไม่ใช่ ครบ หรือ ไม่ครบ)
        const status = unknown
          ? STATUS_UNKNOWN
          : evaluation.missingVaccines.length
            ? STATUS_INCOMPLETE
            : evaluation.reviewRuleNames?.length
              ? STATUS_REVIEW
              : evaluation.pendingVaccines?.length
                ? STATUS_PENDING
                : STATUS_COMPLETE;
        // badge แสดงเฉพาะ ครบ/ตรวจสอบประวัติ/ไม่ครบ — เหตุผลเต็มอยู่ใน tooltip
        const badge =
          status === STATUS_COMPLETE || status === STATUS_REVIEW ? status : STATUS_INCOMPLETE;
        const details = [
          ...evaluation.missingVaccines,
          ...(evaluation.pendingVaccines || []),
          ...(evaluation.unknownVaccines || []),
        ];
        const tooltipParts = details.length ? [details.join(' · ')] : [];
        if (warnings.length) tooltipParts.push(`ตรวจสอบวันที่: ${warnings.join(' · ')}`);
        // Issue #102: export/PDF ใช้รายละเอียดเดียวกับ tooltip — รายการตรวจสอบประวัติต้องมีข้อสังเกตวันที่ให้แก้ต้นทางได้
        const reasons = tooltipParts.join(' · ');
        return {
          ...record,
          evaluationStatus: status,
          evaluationBadge: badge,
          evaluationDetails: reasons,
          evaluationTooltip: reasons,
          dateWarningDetails,
        };
      });
  }, [data, fiscalYear, quarter, age, rules, ageRules, rulesLoading, rulesError, evaluationDay]);
  const facilities = [
    ...new Map(processed.map((record) => [record.hoscode, record.hosname])).entries(),
  ].sort();
  const filtered = processed.filter(
    (record) =>
      (!facility || record.hoscode === facility) &&
      (!statusFilter || record.evaluationStatus === statusFilter) &&
      `${record.name} ${record.lname} ${record.cid} ${record.pid} ${record.addr || ''}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );
  type Row = (typeof processed)[number];
  const columns: ColumnDef<Row>[] = [
    { header: 'สถานบริการ', accessorFn: (record) => `${record.hoscode} ${record.hosname}` },
    { header: 'CID', accessorKey: 'cid' },
    { header: 'ชื่อ-สกุล', accessorFn: (record) => `${record.name} ${record.lname}` },
    { header: 'วันเกิด', accessorFn: (record) => formatDateStr(record.birth) },
    { header: 'ที่อยู่', accessorFn: (record) => hdcValue(record.addr) },
    { header: 'ประเภทพื้นที่', accessorFn: (record) => hdcValue(record.check_typearea) },
    {
      header: 'ผลการประเมิน',
      accessorKey: 'evaluationBadge',
      cell: ({ row }) => (
        <div title={row.original.evaluationTooltip || row.original.evaluationBadge}>
          <span
            className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE_CLASSES[row.original.evaluationBadge] ?? 'bg-red-100 text-red-700'}`}
          >
            {row.original.evaluationBadge}
          </span>
          {/* Issue #130: ข้อสังเกตวันที่แสดงใต้ badge โดยไม่ต้องชี้เมาส์ */}
          {row.original.dateWarningDetails.length > 0 && (
            <ul className="text-xs text-amber-800 mt-1 space-y-0.5">
              {row.original.dateWarningDetails.map((warning) => (
                <li key={warning.message}>{warning.message}</li>
              ))}
            </ul>
          )}
        </div>
      ),
    },
    {
      header: 'วัคซีนตามกลุ่มอายุ',
      id: 'history',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => setSelected(row.original)}>
          ดูรายละเอียด
        </Button>
      ),
    },
  ];
  const filename = `EPI_View1_${age}yr_${fiscalYear}_${quarter}`;
  const exportRows = () =>
    getHdcExportRows(filtered, ageRules).map((row, index) => ({
      ...row,
      ผลการประเมิน: filtered[index].evaluationBadge,
      รายละเอียดผล: filtered[index].evaluationDetails,
      รายการตามกลุ่มอายุ: getHdcVaccineRows(filtered[index], ageRules)
        .map((dose) => `${dose.name}: ${dose.date}${dose.note ? ` (${dose.note})` : ''}`)
        .join('\n'),
    }));
  if (isLoading) return <p role="status">กำลังโหลดข้อมูล...</p>;
  if (error) return <p role="alert">{error}</p>;
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">วัคซีนรายชนิดสำหรับกลุ่มอายุ {age} ปี</h2>
        <p className="text-sm text-muted-foreground">
          {rulesLoading ? 'กำลังโหลดเกณฑ์...' : `${ageRules.length} รายการตามกลุ่มอายุ`}
          {ageRules.some(isOutPlanRule) && ' · รายการนอกแผนแสดงประกอบและไม่นับในความครบถ้วน'}
        </p>
        {asOfDate && (
          <p className="text-sm text-muted-foreground">ข้อมูล ณ {formatDateTimeStr(asOfDate)}</p>
        )}
        {rulesError && <p role="alert">โหลดเกณฑ์ไม่สำเร็จ: {rulesError}</p>}
      </div>
      <VaccineRulesGuide rules={rules} viewType={1} isLoading={rulesLoading} error={rulesError} />
      <div className="flex flex-wrap gap-3">
        <input
          aria-label="ค้นหารายชื่อ"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="ชื่อ CID หรือที่อยู่"
          className="border rounded-md p-2 w-full sm:w-56"
        />
        <select
          aria-label="สถานบริการ"
          value={facility}
          onChange={(event) => setFacility(event.target.value)}
          className="border rounded-md p-2 max-w-full"
        >
          <option value="">ทุกสถานบริการ</option>
          {facilities.map(([code, name]) => (
            <option key={code} value={code}>
              {code} — {name}
            </option>
          ))}
        </select>
        <select
          aria-label="ผลการประเมิน"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          className="border rounded-md p-2"
        >
          <option value="">ทุกผลการประเมิน</option>
          {STATUS_OPTIONS.map((status) => (
            <option key={status}>{status}</option>
          ))}
        </select>
        <Button variant="outline" onClick={() => exportToExcel(exportRows(), filename)}>
          Excel พร้อมวัคซีนตามอายุ
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            exportToPdf(
              filtered.map((record) => ({
                สถานบริการ: record.hoscode,
                'ชื่อ-สกุล': `${record.name} ${record.lname}`,
                ที่อยู่: hdcValue(record.addr),
                ประเภทพื้นที่: hdcValue(record.check_typearea),
                ผลการประเมิน: record.evaluationBadge,
                รายละเอียด: record.evaluationDetails,
              })),
              filename,
              `วัคซีนรายชนิด อายุ ${age} ปี`,
            )
          }
        >
          PDF รายชื่อ
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        แสดง {filtered.length} จาก {processed.length} คน
      </p>
      <EpiDataTable data={filtered} columns={columns} />
      <VaccineHistoryModal
        rules={ageRules}
        caption={`รายการวัคซีนสำหรับกลุ่มอายุ ${age} ปี`}
        showHdcResult={false}
        record={selected}
        isOpen={!!selected}
        onClose={() => setSelected(null)}
        inapplicableRules={
          selected ? evaluateDynamicV1(selected, rules, evaluationDay).inapplicableRules : []
        }
        warnings={selected ? getRecordDateWarningDetails(selected, ageRules, rules) : []}
        warningsStatus={rulesLoading ? 'กำลังโหลดเกณฑ์...' : rulesError || undefined}
      />
    </div>
  );
}
