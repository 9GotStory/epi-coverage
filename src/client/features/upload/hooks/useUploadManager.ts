import { parseHdcFile } from '@shared/import/parseHdcFile';
import {
  type ImportMode,
  type ImportPreflight,
  type ImportUndoPreview,
  type ImportUndoRefusal,
  isZipName,
  type TypedConfirmations,
} from '@shared/imports';
import { useState, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';
import { toast } from 'sonner';
import {
  confirmImport,
  LostResponseError,
  preflightImport,
  previewImportUndo,
  regenerateSummaries,
  ServerAnswerError,
  undoImport,
} from '../../../shared/lib/api';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { getAgeGroupFromTable, getAgeFromTable } from '../utils/uploadHelpers';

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

export type UploadStatus =
  'idle' | 'parsing' | 'preflighting' | 'confirming' | 'importing' | 'success' | 'error';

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

const REIMPORT_RECOVERY = 'วิธีแก้: นำเข้าไฟล์ที่ถูกต้องอีกครั้งแบบ "ซิงค์ไฟล์เต็ม"';
/** Why an Import Undo is refused (ADR-0009), with the recovery where one exists (CONTEXT.md §47). */
export const UNDO_REFUSAL_TEXT: Record<ImportUndoRefusal, { reason: string; recovery?: string }> = {
  NO_BATCH: { reason: 'ยังไม่มีการนำเข้าของกลุ่มอายุและปีงบประมาณนี้ จึงไม่มีการนำเข้าให้ย้อน' },
  ALREADY_UNDONE: {
    reason: 'การนำเข้าล่าสุดถูกย้อนไปแล้ว ระบบย้อนได้เพียงขั้นเดียว',
    recovery: REIMPORT_RECOVERY,
  },
  NEWER_IMPORT: {
    reason: 'มีการนำเข้าที่ใหม่กว่าเขียนข้อมูลของกลุ่มอายุและปีงบประมาณนี้แล้ว',
    recovery: REIMPORT_RECOVERY,
  },
  UPDATED_EXISTING: {
    reason: 'การนำเข้าล่าสุดอัปเดตข้อมูลเด็กที่มีอยู่แล้ว ระบบคืนค่าวัคซีนที่ถูกเขียนทับไม่ได้',
    recovery: REIMPORT_RECOVERY,
  },
  RECORDS_DIFFER: {
    reason: 'รายการในฐานข้อมูลไม่ตรงกับที่การนำเข้าล่าสุดบันทึกไว้ ระบบจึงไม่ทราบแน่ชัดว่าแถวใดถูกเปลี่ยน',
    recovery: REIMPORT_RECOVERY,
  },
};

/** What an administrator reads when the server gave no preview or no Import Undo. */
function undoErrorText(err: unknown) {
  if (!(err instanceof ServerAnswerError)) return 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ โปรดลองใหม่อีกครั้ง';
  const { code = '' } = err;
  if (code in UNDO_REFUSAL_TEXT) return UNDO_REFUSAL_TEXT[code as ImportUndoRefusal].reason;
  if (code === 'TOO_MANY_IMPORT_REQUESTS') return 'ส่งคำขอถี่เกินไป โปรดรอ 1 นาทีแล้วลองใหม่';
  if (code === 'SESSION_ENDED') return 'เซสชันสิ้นสุดแล้ว โปรดเข้าสู่ระบบใหม่';
  if (code === 'FORBIDDEN') return 'บัญชีนี้ไม่มีสิทธิ์ย้อนการนำเข้า';
  return 'เซิร์ฟเวอร์ขัดข้อง โปรดลองใหม่อีกครั้ง';
}

export interface ImportUndoResult {
  targetTable: TargetTable;
  fiscalYear: string;
  deactivated: number;
  reactivated: number;
  /** No Active Records are left, so there is no Dashboard Summary any more (CONTEXT.md §44). */
  summaryRemoved: boolean;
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
      setErrorMsg('');
      if (isZipName(selected.name)) {
        setStatus('idle');
        return; // the browser has no password for it, so there is no preview
      }
      setStatus('parsing');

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
  }, []);

  const handleSyncAll = useCallback(async () => {
    if (!fiscalYear) return; // Issue #136: never regenerate a year the admin did not choose
    setIsSyncing(true);
    let wroteNothing = false;
    try {
      const { age_groups } = await regenerateSummaries(Number(fiscalYear));
      const emptyLabels = SUMMARY_REGENERATION_TABLES.filter(
        (table) => !age_groups.includes(getAgeGroupFromTable(table)),
      ).map((table) => TABLE_LABEL[table]);
      if (age_groups.length === 0) {
        toast.error(`ไม่มีข้อมูลปีงบประมาณ ${fiscalYear} ในทุกกลุ่มอายุ — ปีนี้จึงไม่มีสรุป Dashboard`);
      } else if (emptyLabels.length > 0) {
        toast.warning(
          `ประมวลผลปีงบประมาณ ${fiscalYear} แล้ว ${age_groups.length} กลุ่มอายุ · ${emptyLabels.join(', ')} ไม่มีข้อมูลปีนี้ จึงไม่มีสรุป`,
        );
      } else {
        toast.success('ประมวลผล Dashboard สำหรับทุกกลุ่มอายุเรียบร้อยแล้ว!');
      }
    } catch (error) {
      console.error(error);
      // The Worker writes all summaries or none, so a refusal changed nothing
      wroteNothing = error instanceof ServerAnswerError;
      toast.error(
        wroteNothing
          ? 'ประมวลผลไม่สำเร็จ สรุป Dashboard ยังเป็นชุดเดิม โปรดลองใหม่อีกครั้ง'
          : 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ สรุป Dashboard อาจประมวลผลแล้ว กดประมวลผลอีกครั้งได้',
      );
    }
    if (!wroteNothing) {
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaries'] });
      // Issue #22: Comparison reads must refresh too (separate query family), plus
      // the summary-derived usable comparison years.
      queryClient.invalidateQueries({ queryKey: ['dashboardSummariesMultiYear'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaryYears'] });
    }
    setIsSyncing(false);
  }, [fiscalYear, queryClient]);

  const loadUndoPreview = useCallback(async (table: TargetTable | '', year: string) => {
    const request = ++undoRequestRef.current;
    setUndoPreview(null);
    if (!table || !year) return;
    try {
      const preview = await previewImportUndo(Number(year), getAgeGroupFromTable(table));
      if (request === undoRequestRef.current) setUndoPreview(preview);
    } catch (err) {
      console.error(err);
      if (request === undoRequestRef.current)
        setUndoError(`ตรวจสอบการนำเข้าล่าสุดไม่สำเร็จ: ${undoErrorText(err)}`);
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

  /** One confirm click: the server checks again that the Batch can be undone. */
  const confirmUndo = useCallback(async () => {
    if (!undoPreview?.eligible || !undoTable || isUndoing) return;
    const { fiscal_year, age_group, batch } = undoPreview;
    const fiscalYear = String(fiscal_year);
    const refreshQueries = () => {
      queryClient.invalidateQueries({ queryKey: ['epiData'] });
      // A Fiscal Year disappears with its last Active Records
      queryClient.invalidateQueries({ queryKey: ['availableYears'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaries'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummariesMultiYear'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummaryYears'] });
    };
    setIsUndoing(true);
    setUndoError('');
    try {
      await undoImport(batch);
    } catch (err) {
      console.error(err);
      const isLost = !(err instanceof ServerAnswerError);
      const current = await previewImportUndo(fiscal_year, age_group).catch(() => null);
      const isSameBatch = current?.batch?.batch_id === batch.batch_id;
      // The Batch itself tells the outcome, whatever went wrong: an earlier request whose answer was lost
      // may have undone it (CONTEXT.md §50)
      const isUndone =
        isSameBatch && current?.eligible === false && current.refusal === 'ALREADY_UNDONE';
      if (!isUndone) {
        setUndoPreview(current);
        if (!current) setUndoFiscalYearState(''); // choosing it again asks for the preview again
        if (!isLost || isSameBatch) {
          setUndoError(`ย้อนการนำเข้าไม่สำเร็จ: ${undoErrorText(err)}`);
        } else {
          setUndoError(
            current
              ? 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ และมีการนำเข้าที่ใหม่กว่าแล้ว รายการด้านล่างไม่ใช่การนำเข้าที่สั่งย้อน โปรดตรวจสอบก่อนยืนยัน'
              : 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ การนำเข้าอาจถูกย้อนแล้ว โปรดเลือกปีงบประมาณอีกครั้งเพื่อตรวจสอบ',
          );
        }
        if (isLost) refreshQueries();
        setIsUndoing(false);
        return;
      }
    }

    setUndoResult({
      targetTable: undoTable,
      fiscalYear,
      // An Import Undo changes exactly what its preview showed, or nothing (ADR-0009)
      deactivated: undoPreview.would_deactivate,
      reactivated: undoPreview.would_reactivate,
      summaryRemoved: undoPreview.active_after === 0,
    });
    setUndoPreview(null);
    refreshQueries();
    setIsUndoing(false);
  }, [undoPreview, undoTable, isUndoing, queryClient]);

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
