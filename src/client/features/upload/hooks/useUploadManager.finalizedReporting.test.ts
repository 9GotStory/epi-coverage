// @vitest-environment jsdom
/**
 * Issue #217 — an Import whose Batch the server finalized (CONTEXT.md §48) is never reported as a failed Import:
 * a failing summary step is reported as what it is, and a chunk answer that did not arrive (a network error,
 * not only a 405) is handled like a Lost Response (CONTEXT.md §50) by checking the Batch.
 *
 * Seam: `useUploadManager` with only external boundaries mocked (`fetchApi`, the file parser, `sonner`);
 * the real error classes of the API module are kept. All records are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { useUploadManager } from './useUploadManager';
import { ServerAnswerError } from '../../../shared/lib/api';

const api = vi.hoisted(() => ({ fetchApi: vi.fn() }));
const parser = vi.hoisted(() => ({ parseHdcFile: vi.fn() }));
vi.mock('../../../shared/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchApi: api.fetchApi,
}));
vi.mock('../utils/parseHdcFile', () => ({ parseHdcFile: parser.parseHdcFile }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const NOT_FINALIZED = 'ระบบยังไม่ปิดการนำเข้าชุดนี้ กรุณานำเข้าไฟล์ใหม่อีกครั้ง';
const LOST = 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ — คำขออาจทำงานสำเร็จแล้ว โปรดตรวจสอบก่อนทำซ้ำ';
const SUMMARY_QUERY_KEYS = [
  ['dashboardSummaries'],
  ['dashboardSummariesMultiYear'],
  ['dashboardSummaryYears'],
  ['epiData'],
];

/** `count` synthetic children of one facility; 1,001 rows are three chunks of 500, 500 and 1. */
const syntheticRows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    hoscode: '00001',
    hosname: 'หน่วยจำลอง',
    pid: String(i + 1),
    cid: String(i + 1).padStart(13, '0'),
    sex: '1',
    birth: '2024-11-15',
    check_vhid: '00000101',
    name: 'สมมติ',
    lname: 'ทดสอบ',
  }));

const preflight = {
  success: true,
  batchId: 'server-echo',
  targetTable: 'Epi_1_Year',
  fiscalYear: '2569',
  mode: 'sync',
  matched: 0,
  newRows: 1,
  wouldDeactivate: 0,
  activeBefore: 0,
  outsideCohort: 0,
  byHoscode: [
    {
      hoscode: '00001',
      activeBefore: 0,
      matched: 0,
      newRows: 1,
      wouldDeactivate: 0,
      outsideCohort: 0,
    },
  ],
  risk: { zeroMatchHoscodes: [], shrinkOverThreshold: false, outsideCohortBirthRange: false },
  cohortBirthRange: { start: '2024-10-01', end: '2025-09-30' },
  outsideCohortFiscalYear: null,
  requiredConfirmations: null,
  shrinkThreshold: 0.2,
};

type Preview = (batchId: string) => unknown;
interface Stub {
  /** What the chunk with this index does instead of answering normally. */
  chunk?: { index: number; outcome: () => unknown };
  /** What previewEpiImportUndo answers (or throws). */
  preview?: Preview;
  /** What saveDashboardSummary does. */
  saveSummary?: () => unknown;
}
function stubApi({
  chunk,
  preview = finalizedPreview,
  saveSummary = () => ({ data: { success: true } }),
}: Stub) {
  api.fetchApi.mockImplementation(
    async (action: string, payload: { options?: { chunkIndex: number; totalChunks: number } }) => {
      if (action === 'preflightEpiImport') return { data: preflight };
      if (action === 'upsertEpiData') {
        const { chunkIndex, totalChunks } = payload.options!;
        if (chunk && chunkIndex === chunk.index) return chunk.outcome();
        return {
          data: {
            success: true,
            inserted: 500,
            updated: 0,
            finalized: chunkIndex === totalChunks - 1,
            deactivated: 0,
          },
        };
      }
      if (action === 'previewEpiImportUndo') return { data: preview(batchOf()) };
      if (action === 'getEpiData') return { data: syntheticRows(1) };
      if (action === 'getVaccineRules') return { data: [] };
      if (action === 'saveDashboardSummary') return saveSummary();
      return { data: { success: true } };
    },
  );
}
const calls = (action: string) =>
  api.fetchApi.mock.calls.filter(([name]) => name === action).map(([, payload]) => payload);
const batchOf = () => (calls('preflightEpiImport')[0] as { batchId: string }).batchId;
/** Every chunk sent, in order; a resent chunk would show up twice. */
const chunkIndexesSent = () =>
  calls('upsertEpiData').map(
    (payload) => (payload as { options: { chunkIndex: number } }).options.chunkIndex,
  );
/** The answer never arrived: `fetch` itself rejected. */
const networkError = () => {
  throw new TypeError('Failed to fetch');
};

async function importRows(count: number) {
  parser.parseHdcFile.mockResolvedValue({
    rows: syntheticRows(count),
    columns: Object.keys(syntheticRows(1)[0]),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useUploadManager(), { wrapper });
  await act(async () => {
    result.current.setFiscalYear('2569');
    result.current.setImportMode('sync');
  });
  await act(async () => {
    await result.current.handleDrop([new File(['x'], 'EPI-1YEAR.xlsx')]);
  });
  await act(async () => {
    await result.current.handleUpload();
  });
  await act(async () => {
    await result.current.confirmUpload();
  });
  return { result, invalidate };
}

const finalizedPreview: Preview = (batchId) => ({
  targetTable: 'Epi_1_Year',
  fiscalYear: '2569',
  eligible: false,
  reason: 'updated_existing',
  batchId,
  mode: 'sync',
  importedAt: '2026-11-12T03:00:00.000Z',
  importedBy: 'admin@example.test',
});
const notFinalizedPreview: Preview = (batchId) => ({
  targetTable: 'Epi_1_Year',
  fiscalYear: '2569',
  eligible: false,
  reason: 'in_progress',
  batchId,
  mode: 'sync',
  importedAt: null,
  importedBy: 'admin@example.test',
});

beforeEach(() => {
  api.fetchApi.mockReset();
  parser.parseHdcFile.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Issue #217 — a failing summary step after Finalize is not a failed Import', () => {
  it.each<[string, () => unknown]>([
    [
      'the server refuses the summary write',
      () => ({ data: { success: false, error: 'write failed' } }),
    ],
    ['the answer to the summary write is lost', networkError],
  ])(
    'when %s, the Import is a success with its counts, the summary is marked as failed and the queries refresh',
    async (_case, saveSummary) => {
      stubApi({ saveSummary });
      const { result, invalidate } = await importRows(1001);

      expect(result.current.status).toBe('success');
      expect(result.current.errorMsg).toBe('');
      expect(result.current.summaryFailed).toBe(true);
      expect(result.current.summarySkipped).toBe(false);
      expect(result.current.results).toEqual({ inserted: 1500, updated: 0, deactivated: 0 });
      expect(result.current.countsNotReceived).toBe(false);
      expect(chunkIndexesSent()).toEqual([0, 1, 2]);
      for (const queryKey of SUMMARY_QUERY_KEYS)
        expect(invalidate).toHaveBeenCalledWith({ queryKey });
    },
  );

  it('a summary step that works leaves the summary unmarked', async () => {
    stubApi({});
    const { result } = await importRows(1001);

    expect(result.current.status).toBe('success');
    expect(result.current.summaryFailed).toBe(false);
  });

  it('starting over clears the failed-summary mark', async () => {
    stubApi({ saveSummary: networkError });
    const { result } = await importRows(1001);
    expect(result.current.summaryFailed).toBe(true);

    await act(async () => {
      result.current.handleReset();
    });
    expect(result.current.summaryFailed).toBe(false);
  });
});

describe('Issue #217 — a chunk answer lost by a network error is handled like a Lost Response', () => {
  it('a lost last-chunk answer whose Batch the server finalized finishes as a success without counts', async () => {
    stubApi({ chunk: { index: 2, outcome: networkError }, preview: finalizedPreview });
    const { result } = await importRows(1001);

    expect(calls('previewEpiImportUndo')).toEqual([
      { targetTable: 'Epi_1_Year', fiscalYear: '2569' },
    ]);
    expect(result.current.status).toBe('success');
    expect(result.current.countsNotReceived).toBe(true);
    expect(result.current.summaryFailed).toBe(false);
    expect(calls('saveDashboardSummary')).toHaveLength(5);
    expect(chunkIndexesSent()).toEqual([0, 1, 2]);
  });

  it('a lost earlier-chunk answer sends no later chunk, resends none and follows the check', async () => {
    stubApi({ chunk: { index: 1, outcome: networkError }, preview: notFinalizedPreview });
    const { result } = await importRows(1001);

    expect(chunkIndexesSent()).toEqual([0, 1]);
    expect(calls('previewEpiImportUndo')).toHaveLength(1);
    expect(result.current.status).toBe('error');
    expect(result.current.errorMsg).toBe(NOT_FINALIZED);
    expect(calls('saveDashboardSummary')).toHaveLength(0);
  });

  it('when the check cannot be answered either, the admin is told to look at Import Undo before importing again', async () => {
    stubApi({ chunk: { index: 2, outcome: networkError }, preview: networkError });
    const { result } = await importRows(1001);

    expect(result.current.status).toBe('error');
    expect(result.current.errorMsg).toContain(LOST);
    expect(result.current.errorMsg).toContain('ย้อนการนำเข้าล่าสุด');
    expect(calls('saveDashboardSummary')).toHaveLength(0);
    expect(chunkIndexesSent()).toEqual([0, 1, 2]);
  });
});

describe("Issue #217 — a request the server refused is still a failure with the server's text", () => {
  it.each<[string, () => unknown]>([
    [
      'an error inside the answer',
      () => ({ data: { success: false, error: 'Invalid import scope.' } }),
    ],
    [
      'an error status in the answer',
      () => {
        throw new ServerAnswerError('Invalid import scope.');
      },
    ],
  ])(
    '%s fails the Import without checking the Batch or sending another chunk',
    async (_case, outcome) => {
      stubApi({ chunk: { index: 1, outcome } });
      const { result } = await importRows(1001);

      expect(result.current.status).toBe('error');
      expect(result.current.errorMsg).toBe('Invalid import scope.');
      expect(calls('previewEpiImportUndo')).toHaveLength(0);
      expect(calls('saveDashboardSummary')).toHaveLength(0);
      expect(chunkIndexesSent()).toEqual([0, 1]);
    },
  );
});
