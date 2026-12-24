import { parseHdcFile } from '@shared/import/parseHdcFile';
import type { ImportMode, ImportPreflight, TypedConfirmations } from '@shared/imports';
import { thaiCalendarDay } from '@shared/vaccine/calendarDay';
import { useState, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';
import { toast } from 'sonner';
import {
  confirmImport,
  fetchApi,
  fetchVaccineRules,
  LostResponseError,
  preflightImport,
  ServerAnswerError,
} from '../../../shared/lib/api';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { calcGroupSummary } from '../../../shared/utils/dashboardLogic';

import { evaluateDynamicV1, evaluateDynamicV2, markSourceAware } from '@shared/vaccine/ruleEngine';
import { getAgeGroupFromTable, getAgeFromTable } from '../utils/uploadHelpers';
import { getBirthDateRangeForQuarter } from '../../../shared/utils/dateUtils';
import type { EpiRecord } from '../../../shared/types';

async function saveSummary(payload: Record<string, unknown>) {
  const response = await fetchApi('saveDashboardSummary', payload);
  if (response.data?.error || response.data?.success === false)
    throw new Error(response.data.error || 'บันทึกสรุปไม่สำเร็จ');
}

export type TargetTable = 'Epi_1_Year' | 'Epi_2_Year' | 'Epi_3_Year' | 'Epi_5_Year';

export const TABLE_LABEL: Record<TargetTable, string> = {
  Epi_1_Year: 'เด็ก 1 ปี',
  Epi_2_Year: 'เด็ก 2 ปี',
  Epi_3_Year: 'เด็ก 3 ปี',
  Epi_5_Year: 'เด็ก 5 ปี',
};

/** The four Age Group tables Summary Regeneration processes. */
export const SUMMARY_REGENERATION_TABLES: readonly TargetTable[] = [
  'Epi_1_Year',
  'Epi_2_Year',
  'Epi_3_Year',
  'Epi_5_Year',
];

/**
 * Issue #134: writes the Dashboard Summaries (`_all` + Q1–Q4) of one table and Fiscal Year from its
 * Active Records, for both Summary Regeneration and the post-import step. A table with no Active Records
 * gets no summary at all and its existing rows are left untouched (CONTEXT.md §44). An empty cohort or
 * quarter inside a table with records is still a real 0. Returns false when the table was skipped.
 * Issue #238: `evaluationDay` is the Thai calendar day the whole operation evaluates on.
 */
async function writeTableSummaries(
  targetTable: TargetTable,
  fiscalYear: string,
  evaluationDay: string,
): Promise<boolean> {
  const fullDataRes = await fetchApi('getEpiData', {
    targetTable,
    fiscalYear: Number(fiscalYear),
    hoscode: '00588',
  });
  const fullData = fullDataRes.data; // getEpiData คืน array ตรงๆ (ถ้าไม่มี sheet คืน [])
  if (!Array.isArray(fullData)) throw new Error('รูปแบบข้อมูล EPI ไม่ถูกต้อง (ต้องเป็น array)');
  if (fullData.length === 0) return false;

  // ดึง Rules จาก Database สำหรับปีงบประมาณและกลุ่มอายุนี้
  const ageGroup = getAgeGroupFromTable(targetTable);
  const rules = await fetchVaccineRules(Number(fiscalYear), ageGroup);

  // View 1 ใช้ rules จากฐานข้อมูล (view_type=1) ร่วมกับหน้ารายบุคคล; View 2 ใช้ view_type=2
  const dbRules = markSourceAware(rules);
  const evalV1 = (r: EpiRecord) => evaluateDynamicV1(r, dbRules, evaluationDay);
  const evalV2 = (r: EpiRecord) => evaluateDynamicV2(r, dbRules, evaluationDay);

  const targetAge = getAgeFromTable(targetTable);
  const rangeAll = getBirthDateRangeForQuarter(Number(fiscalYear), 'all', targetAge);
  const cohortAll = fullData.filter(
    (record: EpiRecord) =>
      new Date(record.birth) >= rangeAll.start && new Date(record.birth) <= rangeAll.end,
  );
  const summaryAll = calcGroupSummary(cohortAll, evalV1, evalV2, Number(fiscalYear), dbRules);
  await saveSummary({
    targetTable,
    fiscalYear: Number(fiscalYear),
    quarter: 'all',
    summaryData: JSON.stringify(summaryAll),
  });

  for (const q of [1, 2, 3, 4] as const) {
    const { start, end } = getBirthDateRangeForQuarter(Number(fiscalYear), q, targetAge);
    const quarterData = fullData.filter((record: EpiRecord) => {
      if (!record.birth) return false;
      const bDate = new Date(record.birth);
      return bDate >= start && bDate <= end;
    });
    const summaryQ = calcGroupSummary(quarterData, evalV1, evalV2, Number(fiscalYear), dbRules);
    await saveSummary({
      targetTable,
      fiscalYear: Number(fiscalYear),
      quarter: q,
      summaryData: JSON.stringify(summaryQ),
    });
  }
  return true;
}
export type UploadStatus =
  | 'idle'
  | 'parsing'
  | 'preflighting'
  | 'confirming'
  | 'importing'
  | 'generating_summary'
  | 'success'
  | 'error';

const EXAMINE_AGAIN =
  'ข้อมูลเดิมเปลี่ยนไปหลังจากตรวจสอบไฟล์ ยังไม่ได้นำเข้าข้อมูล โปรดกด "ตรวจสอบก่อนนำเข้า" อีกครั้ง';

/** What to do about each refusal of the Worker. Nothing was imported in any of them. */
const IMPORT_REFUSAL_TEXT: Record<string, string> = {
  DIFFERENT_FILE: 'ไฟล์ไม่ตรงกับไฟล์ที่ตรวจสอบ ยังไม่ได้นำเข้าข้อมูล โปรดกด "ตรวจสอบก่อนนำเข้า" อีกครั้ง',
  // The panel accepts only the numbers of the Preflight, so a mismatch means that they have changed
  TYPED_NUMBER_MISMATCH: EXAMINE_AGAIN,
  STALE_PREFLIGHT: EXAMINE_AGAIN,
  IMPORT_FILE_TOO_LARGE: 'ไฟล์ใหญ่เกิน 10 MB ยังไม่ได้นำเข้าข้อมูล',
  TOO_MANY_IMPORT_REQUESTS: 'ส่งคำขอนำเข้าถี่เกินไป ยังไม่ได้นำเข้าข้อมูล โปรดรอ 1 นาทีแล้วกดอีกครั้ง',
  SESSION_ENDED: 'เซสชันสิ้นสุดแล้ว ยังไม่ได้นำเข้าข้อมูล โปรดเข้าสู่ระบบใหม่',
  FORBIDDEN: 'บัญชีนี้ไม่มีสิทธิ์นำเข้าข้อมูล',
};

function importRefusalText({ code, message }: ServerAnswerError) {
  if (code === 'INVALID_IMPORT_FILE') return message; // written for the administrator
  return IMPORT_REFUSAL_TEXT[code ?? ''] ?? 'เซิร์ฟเวอร์ขัดข้อง ยังไม่ได้นำเข้าข้อมูล โปรดลองใหม่อีกครั้ง';
}

/** Issue #139/#140: why the server refused Import Undo (ADR-0009, ADR-0010); `stale` and `unfinished_mismatch` come only from the undo call itself. */
export type UndoRefusalReason =
  | 'no_batch'
  | 'in_progress'
  | 'already_undone'
  | 'not_recorded'
  | 'updated_existing'
  | 'newer_import'
  | 'stale'
  | 'unfinished_mismatch';
type UndoCallOnlyReason = 'stale' | 'unfinished_mismatch';

const REIMPORT_RECOVERY = 'วิธีแก้: นำเข้าไฟล์ที่ถูกต้องอีกครั้งแบบ "ซิงค์ไฟล์เต็ม"';
/** Thai wording of each refusal, with the recovery where one exists (CONTEXT.md §47). */
export const UNDO_REFUSAL_TEXT: Record<UndoRefusalReason, { reason: string; recovery?: string }> = {
  no_batch: { reason: 'ยังไม่มีการนำเข้าของกลุ่มอายุและปีงบประมาณนี้ จึงไม่มีการนำเข้าให้ย้อน' },
  in_progress: {
    reason: 'การนำเข้าล่าสุดยังอัปโหลดไม่เสร็จ จึงยังย้อนไม่ได้',
    recovery: 'รอให้การนำเข้าเสร็จแล้วลองใหม่ หรือนำเข้าไฟล์ที่ถูกต้องอีกครั้งแบบ "ซิงค์ไฟล์เต็ม"',
  },
  already_undone: {
    reason: 'การนำเข้าล่าสุดถูกย้อนไปแล้ว ระบบย้อนได้เพียงขั้นเดียว',
    recovery: REIMPORT_RECOVERY,
  },
  not_recorded: {
    reason: 'การนำเข้าล่าสุดทำก่อนมีระบบย้อนการนำเข้า ระบบจึงไม่ทราบแน่ชัดว่าแถวใดถูกเปลี่ยน',
    recovery: REIMPORT_RECOVERY,
  },
  updated_existing: {
    reason: 'การนำเข้าล่าสุดอัปเดตข้อมูลเด็กที่มีอยู่แล้ว ระบบคืนค่าวัคซีนที่ถูกเขียนทับไม่ได้',
    recovery: REIMPORT_RECOVERY,
  },
  newer_import: {
    reason: 'มีการนำเข้าที่ใหม่กว่าเขียนข้อมูลของกลุ่มอายุและปีงบประมาณนี้แล้ว',
    recovery: REIMPORT_RECOVERY,
  },
  stale: { reason: 'ตัวอย่างล้าสมัยเพราะข้อมูลเปลี่ยนไปหลังแสดงผล โปรดตรวจตัวเลขใหม่แล้วยืนยันอีกครั้ง' },
  unfinished_mismatch: {
    reason: 'ข้อมูลไม่ตรงกับการย้อนที่ยังไม่เสร็จแล้ว ระบบจึงย้อนต่อให้เสร็จไม่ได้ โปรดติดต่อผู้ดูแลระบบ',
  },
};

interface UndoScope {
  targetTable: TargetTable;
  fiscalYear: string;
}
/** Issue #139: the server-computed preview of Import Undo for the latest written Batch — counts and facility codes only. */
export type ImportUndoPreview = UndoScope &
  (
    | {
        eligible: true;
        unfinished?: false;
        batchId: string;
        mode: 'merge' | 'sync';
        importedAt: string | null;
        importedBy: string | null;
        wouldDeactivate: number;
        wouldReactivate: number;
        activeAfter: number;
        summariesWillBeRemoved: boolean;
        byHoscode: Array<{ hoscode: string; wouldDeactivate: number; wouldReactivate: number }>;
      }
    // Issue #140: an Unfinished Import Undo; the counts are its plan, so there is no per-facility breakdown.
    | {
        eligible: true;
        unfinished: true;
        batchId: string;
        mode: 'merge' | 'sync';
        importedAt: string | null;
        importedBy: string | null;
        startedBy: string | null;
        startedAt: string;
        wouldDeactivate: number;
        wouldReactivate: number;
        activeAfter: number;
        summariesWillBeRemoved: boolean;
      }
    | {
        eligible: false;
        reason: Exclude<UndoRefusalReason, UndoCallOnlyReason>;
        batchId?: string;
        mode?: 'merge' | 'sync';
        importedAt?: string | null;
        importedBy?: string | null;
      }
  );
export interface ImportUndoResult extends UndoScope {
  deactivated: number;
  reactivated: number;
  summariesRemoved: boolean;
  summaryFailed: boolean;
}

/** The columns of a parsed, validated row that the preview table shows. */
type PreviewRow = {
  birth: string;
  sex?: string | number;
} & Partial<
  Record<
    | 'hoscode'
    | 'hospcode'
    | 'hosp'
    | 'pid'
    | 'cid'
    | 'name'
    | 'lname'
    | 'result'
    | 'addr'
    | 'check_typearea',
    string
  >
>;

export function useUploadManager() {
  const queryClient = useQueryClient();
  const [sourceColumns, setSourceColumns] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [previewData, setPreviewData] = useState<PreviewRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  // Issue #136: no default — a preselected current year caused a wrong-year import; the admin must choose.
  const [fiscalYear, setFiscalYear] = useState<string>('');
  const [targetTable, setTargetTable] = useState<TargetTable>('Epi_1_Year');
  const [importMode, setImportMode] = useState<ImportMode>('merge');

  const [isUploading, setIsUploading] = useState(false);
  const [status, setStatus] = useState<UploadStatus>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [results, setResults] = useState<{
    inserted: number;
    updated: number;
    deactivated: number;
  }>({ inserted: 0, updated: 0, deactivated: 0 });
  const [isSyncing, setIsSyncing] = useState(false);
  /** Issue #134: the last import wrote no Dashboard Summary because its table has no Active Records left. */
  const [summarySkipped, setSummarySkipped] = useState(false);
  /** Issue #217: the last import is written, but its Dashboard Summary step failed; Summary Regeneration retries it. */
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [preflight, setPreflight] = useState<ImportPreflight | null>(null);
  /** What the shown Preflight was about. Confirming sends exactly this, however often it is pressed. */
  const pendingRef = useRef<{
    reference: string;
    file: File;
    fiscalYear: string;
    targetTable: TargetTable;
  } | null>(null);

  // Issue #139: Import Undo has its own scope, with no default table or year (consistent with #136).
  const [undoTable, setUndoTableState] = useState<TargetTable | ''>('');
  const [undoFiscalYear, setUndoFiscalYearState] = useState('');
  const [undoPreview, setUndoPreview] = useState<ImportUndoPreview | null>(null);
  const [undoResult, setUndoResult] = useState<ImportUndoResult | null>(null);
  const [undoError, setUndoError] = useState('');
  const [isUndoing, setIsUndoing] = useState(false);
  const undoRequestRef = useRef(0); // only the latest preview request may land

  const handleDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (acceptedFiles.length === 0 || isUploading) return;
      setPreviewData([]);
      setSourceColumns([]);
      setTotalRows(0);
      const selected = acceptedFiles[0];
      setFile(selected);
      setStatus('parsing');
      setErrorMsg('');

      try {
        // Only to show the file and its mistakes at once: the Worker reads and checks it itself
        const { rows: cleaned, columns } = await parseHdcFile(
          selected,
          getAgeFromTable(targetTable),
        );
        setSourceColumns(columns);
        setTotalRows(cleaned.length);
        setPreviewData(cleaned.slice(0, 10) as PreviewRow[]); // Show 10 rows
        setStatus('idle');
      } catch (err) {
        console.error(err);
        setStatus('error');
        setFile(null); // Reset file if validation fails
        setErrorMsg(errorMessage(err, 'ไม่สามารถอ่านไฟล์ Excel ได้ โปรดตรวจสอบรูปแบบไฟล์'));
      }
    },
    [targetTable, isUploading],
  );

  /** Phase 1 (Issue #111): the Worker examines the file. Nothing is written until confirmUpload(). */
  const handleUpload = useCallback(async () => {
    if (!file || !fiscalYear || isUploading || status === 'parsing' || status === 'confirming')
      return;
    setIsUploading(true);
    setStatus('preflighting');
    setErrorMsg('');

    try {
      // A copy: the file on the disk may be changed or moved before it is sent again
      const copy = new File([await file.arrayBuffer()], file.name, { type: file.type });
      const ageGroup = getAgeGroupFromTable(targetTable);
      setPreflight(await preflightImport(Number(fiscalYear), ageGroup, importMode, copy));
      pendingRef.current = { reference: uuidv4(), file: copy, fiscalYear, targetTable };
      setStatus('confirming');
    } catch (err) {
      console.error(err);
      setStatus('error');
      setErrorMsg(
        err instanceof ServerAnswerError
          ? importRefusalText(err)
          : 'ตรวจสอบไฟล์ไม่สำเร็จ ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ ยังไม่ได้นำเข้าข้อมูล โปรดลองใหม่อีกครั้ง',
      );
    } finally {
      setIsUploading(false);
    }
  }, [file, fiscalYear, targetTable, importMode, isUploading, status]);

  const cancelPreflight = useCallback(() => {
    pendingRef.current = null;
    setPreflight(null);
    setErrorMsg('');
    setStatus('idle');
  }, []);

  /** Phase 2: imports the examined file in one request, with one typed number per risk that was found. */
  const confirmUpload = useCallback(
    async (typed: TypedConfirmations = {}) => {
      const pending = pendingRef.current;
      if (!pending || !preflight || isUploading) return;
      const { reference, file, fiscalYear, targetTable } = pending;
      setIsUploading(true);
      setStatus('importing');
      setErrorMsg('');

      try {
        const confirm = () =>
          confirmImport(Number(fiscalYear), getAgeGroupFromTable(targetTable), reference, {
            file,
            preflight,
            typed,
          });
        // After a Lost Response the same reference answers with the original outcome (CONTEXT.md §50)
        const { inserted, updated, deactivated } = await confirm().catch((err: unknown) => {
          if (err instanceof LostResponseError) return confirm();
          throw err;
        });
        setResults({ inserted, updated, deactivated });
      } catch (err) {
        console.error(err);
        const refused = err instanceof ServerAnswerError;
        setErrorMsg(
          refused
            ? importRefusalText(err)
            : 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ ข้อมูลอาจนำเข้าแล้ว กด "ยืนยันนำเข้า" อีกครั้งเพื่อดูผล ระบบจะไม่นำเข้าซ้ำ',
        );
        // The same confirmation may be sent again, unless its answer is known and final
        if (refused && err.code !== 'TOO_MANY_IMPORT_REQUESTS') {
          pendingRef.current = null;
          setPreflight(null);
          setStatus('error');
        } else {
          setStatus('confirming');
        }
        setIsUploading(false);
        return;
      }

      setStatus('generating_summary');
      setSummarySkipped(false);
      setSummaryFailed(false);
      // Issue #217: the Batch is written, so a failure from here on is a failed summary step, never a failed Import.
      try {
        const evaluationDay = thaiCalendarDay(new Date());
        // Issue #134: without Active Records there is no summary.
        setSummarySkipped(!(await writeTableSummaries(targetTable, fiscalYear, evaluationDay)));
      } catch (err) {
        console.error(err);
        setSummaryFailed(true);
      }
      pendingRef.current = null;
      setPreflight(null);
      setStatus('success');
      setIsUploading(false);

      queryClient.invalidateQueries({ queryKey: ['epiData'] });
      // A Fiscal Year appears with its first records
      queryClient.invalidateQueries({ queryKey: ['availableYears'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaries'] });
      // Issue #22: Comparison reads must refresh too (separate query family), plus
      // the summary-derived usable comparison years.
      queryClient.invalidateQueries({ queryKey: ['dashboardSummariesMultiYear'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaryYears'] });
      queryClient.invalidateQueries({ queryKey: ['vaccineRules'] });
    },
    [preflight, queryClient, isUploading],
  );

  const handleReset = useCallback(() => {
    pendingRef.current = null;
    setPreflight(null);
    setFile(null);
    setPreviewData([]);
    setSourceColumns([]);
    setTotalRows(0);
    setStatus('idle');
    setErrorMsg('');
    setSummarySkipped(false);
    setSummaryFailed(false);
  }, []);

  const handleSyncAll = useCallback(async () => {
    if (!fiscalYear) return; // Issue #136: never regenerate a year the admin did not choose
    setIsSyncing(true);
    // Issue #134: refresh unless the run certainly wrote nothing; a failure part-way may follow saved tables.
    let wroteNothing = false;
    try {
      const evaluationDay = thaiCalendarDay(new Date());
      const skippedLabels: string[] = [];
      for (const table of SUMMARY_REGENERATION_TABLES) {
        if (!(await writeTableSummaries(table, fiscalYear, evaluationDay)))
          skippedLabels.push(TABLE_LABEL[table]);
      }
      if (skippedLabels.length === SUMMARY_REGENERATION_TABLES.length) {
        wroteNothing = true;
        toast.error(`ไม่มีข้อมูลปีงบประมาณ ${fiscalYear} ในทุกกลุ่มอายุ — ไม่ได้บันทึกสรุป`);
      } else if (skippedLabels.length > 0) {
        const regeneratedCount = SUMMARY_REGENERATION_TABLES.length - skippedLabels.length;
        toast.warning(
          `ประมวลผลปีงบประมาณ ${fiscalYear} แล้ว ${regeneratedCount} กลุ่มอายุ · ข้าม${skippedLabels.join(', ')} (ไม่มีข้อมูลปีนี้)`,
        );
      } else {
        toast.success('ประมวลผล Dashboard สำหรับทุกกลุ่มอายุเรียบร้อยแล้ว!');
      }
    } catch (error) {
      console.error(error);
      toast.error('เกิดข้อผิดพลาดในการประมวลผล: ' + errorMessage(error, 'Unknown error'));
    } finally {
      if (!wroteNothing) {
        // Invalidate relevant queries to force dashboard and rules refresh
        queryClient.invalidateQueries({ queryKey: ['dashboardSummaries'] });
        // Issue #22: Comparison reads must refresh too (separate query family), plus
        // the summary-derived usable comparison years.
        queryClient.invalidateQueries({ queryKey: ['dashboardSummariesMultiYear'] });
        queryClient.invalidateQueries({ queryKey: ['dashboardSummaryYears'] });
        queryClient.invalidateQueries({ queryKey: ['vaccineRules'] });
        queryClient.invalidateQueries({ queryKey: ['epiData'] });
      }
      setIsSyncing(false);
    }
  }, [fiscalYear, queryClient]);

  const loadUndoPreview = useCallback(async (table: TargetTable | '', year: string) => {
    const request = ++undoRequestRef.current;
    setUndoPreview(null);
    if (!table || !year) return;
    try {
      const res = await fetchApi('previewEpiImportUndo', { targetTable: table, fiscalYear: year });
      const payload = res.data;
      if (!payload || payload.error || payload.success === false)
        throw new Error(payload?.error || 'เกิดข้อผิดพลาด');
      if (request === undoRequestRef.current) setUndoPreview(payload as ImportUndoPreview);
    } catch (err) {
      console.error(err);
      if (request === undoRequestRef.current)
        setUndoError(`ตรวจสอบการนำเข้าล่าสุดไม่สำเร็จ: ${errorMessage(err, 'เกิดข้อผิดพลาด')}`);
    }
  }, []);

  /** Choosing a table or year starts a fresh preview once both are chosen. */
  const selectUndoScope = useCallback(
    (table: TargetTable | '', year: string) => {
      setUndoTableState(table);
      setUndoFiscalYearState(year);
      setUndoResult(null);
      setUndoError('');
      void loadUndoPreview(table, year);
    },
    [loadUndoPreview],
  );
  const setUndoTable = useCallback(
    (table: TargetTable | '') => selectUndoScope(table, undoFiscalYear),
    [selectUndoScope, undoFiscalYear],
  );
  const setUndoFiscalYear = useCallback(
    (year: string) => selectUndoScope(undoTable, year),
    [selectUndoScope, undoTable],
  );

  const cancelUndo = useCallback(
    () => selectUndoScope(undoTable, ''),
    [selectUndoScope, undoTable],
  );

  /** One confirm click: the server re-checks everything against the previewed counts, then the summaries follow. */
  const confirmUndo = useCallback(async () => {
    const preview = undoPreview;
    if (!preview?.eligible || isUndoing) return;
    setIsUndoing(true);
    setUndoError('');
    try {
      const res = await fetchApi('undoEpiImport', {
        batchId: preview.batchId,
        expected: {
          wouldDeactivate: preview.wouldDeactivate,
          wouldReactivate: preview.wouldReactivate,
        },
      });
      const payload = res.data;
      if (payload?.success !== true) {
        const refusal = UNDO_REFUSAL_TEXT[payload?.reason as UndoRefusalReason];
        setUndoError(
          refusal ? refusal.reason : `ย้อนการนำเข้าไม่สำเร็จ: ${payload?.error || 'เกิดข้อผิดพลาด'}`,
        );
        await loadUndoPreview(preview.targetTable, preview.fiscalYear); // show what the server sees now
        return;
      }
      let summaryFailed = false;
      // The server deletes the summaries itself when no Active Records remain (CONTEXT.md §44); otherwise rewrite them.
      if (!payload.summariesRemoved) {
        try {
          await writeTableSummaries(
            preview.targetTable,
            preview.fiscalYear,
            thaiCalendarDay(new Date()),
          );
        } catch (err) {
          console.error(err);
          summaryFailed = true;
          toast.error('ย้อนการนำเข้าแล้ว แต่สร้างสรุป Dashboard ไม่สำเร็จ โปรดกด "ประมวลผล Dashboard ใหม่"');
        }
      }
      setUndoResult({
        targetTable: preview.targetTable,
        fiscalYear: preview.fiscalYear,
        deactivated: payload.deactivated,
        reactivated: payload.reactivated,
        summariesRemoved: payload.summariesRemoved,
        summaryFailed,
      });
      setUndoPreview(null);
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaries'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummariesMultiYear'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaryYears'] });
      queryClient.invalidateQueries({ queryKey: ['epiData'] });
    } catch (err) {
      console.error(err);
      setUndoError(`ย้อนการนำเข้าไม่สำเร็จ: ${errorMessage(err, 'เกิดข้อผิดพลาด')}`);
      await loadUndoPreview(preview.targetTable, preview.fiscalYear); // Issue #140: the undo may now be unfinished
      // Issue #217: the answer may be lost after the undo ran, so the summaries and records may have changed.
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaries'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummariesMultiYear'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaryYears'] });
      queryClient.invalidateQueries({ queryKey: ['epiData'] });
    } finally {
      setIsUndoing(false);
    }
  }, [undoPreview, isUndoing, loadUndoPreview, queryClient]);

  return {
    sourceColumns,
    file,
    previewData,
    totalRows,
    fiscalYear,
    setFiscalYear,
    targetTable,
    setTargetTable,
    importMode,
    setImportMode,
    isUploading,
    status,
    errorMsg,
    results,
    summarySkipped,
    summaryFailed,
    isSyncing,
    handleDrop,
    handleUpload,
    preflight,
    confirmUpload,
    cancelPreflight,
    handleReset,
    handleSyncAll,
    undoTable,
    setUndoTable,
    undoFiscalYear,
    setUndoFiscalYear,
    undoPreview,
    undoResult,
    undoError,
    isUndoing,
    confirmUndo,
    cancelUndo,
  };
}
