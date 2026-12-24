// @vitest-environment jsdom
/**
 * Issues #139, #249 — Import Undo on the Upload page: the admin picks an Age Group and Fiscal Year, sees
 * the server-computed preview, confirms once, and the Dashboard Summaries follow the Active Records.
 *
 * Seam: `useUploadManager` with only external boundaries mocked (the API module, `sonner`); the real
 * errors of the API module are kept. Synthetic counts only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { LostResponseError, ServerAnswerError } from '../../../shared/lib/api';
import {
  syntheticRow,
  undoPreview,
  undoRefusedAs,
  wrongBatch,
  writtenBatch,
} from '../../../shared/test/importAnswers';
import { useUploadManager } from './useUploadManager';

const api = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  previewImportUndo: vi.fn(),
  undoImport: vi.fn(),
}));
vi.mock('../../../shared/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
  fetchVaccineRules: async () => [],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const REFRESHED = [
  'epiData',
  'availableYears',
  'dashboardSummaries',
  'dashboardSummariesMultiYear',
  'dashboardSummaryYears',
];

/** GAS still keeps the Dashboard Summaries (Issue #252). */
const givenGas = ({ records = [syntheticRow] as unknown[], saved = true } = {}) =>
  api.fetchApi.mockImplementation(async (action: string) => ({
    data: action === 'getEpiData' ? records : { success: saved },
  }));
const savedQuarters = () =>
  api.fetchApi.mock.calls
    .filter(([action]) => action === 'saveDashboardSummary')
    .map(([, payload]) => (payload as { quarter: unknown }).quarter);

async function hookWithPreview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useUploadManager(), { wrapper });
  await act(async () => result.current.setUndoTable('Epi_1_Year'));
  expect(api.previewImportUndo).not.toHaveBeenCalled(); // no year chosen yet
  await act(async () => result.current.setUndoFiscalYear('2569'));
  const refreshed = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
  return { result, refreshed };
}
const confirm = (result: Awaited<ReturnType<typeof hookWithPreview>>['result']) =>
  act(() => result.current.confirmUndo());

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  api.fetchApi.mockReset();
  givenGas();
  api.previewImportUndo.mockReset().mockResolvedValue(undoPreview);
  api.undoImport.mockReset().mockResolvedValue({});
  vi.mocked(toast.error).mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Import Undo in useUploadManager', () => {
  it('starts with no Age Group or year and previews only after both are chosen', async () => {
    const { result } = await hookWithPreview();
    expect(api.previewImportUndo.mock.calls).toEqual([[2569, '1yr']]);
    expect(result.current.undoPreview).toEqual(undoPreview);
    expect(api.undoImport).not.toHaveBeenCalled();
  });

  it('undoes the previewed Batch, then rewrites the summaries and refreshes the pages', async () => {
    const { result, refreshed } = await hookWithPreview();
    await confirm(result);

    expect(api.undoImport.mock.calls).toEqual([[wrongBatch]]);
    expect(savedQuarters()).toEqual(['all', 1, 2, 3, 4]);
    expect(refreshed()).toEqual(REFRESHED);
    expect(result.current.undoResult).toEqual({
      targetTable: 'Epi_1_Year',
      fiscalYear: '2569',
      deactivated: 143,
      reactivated: 181,
      summarySkipped: false,
      summaryFailed: false,
    });
    expect(result.current.undoPreview).toBeNull();
    expect(result.current.isUndoing).toBe(false);
  });

  it('writes no summary when no Active Records are left', async () => {
    givenGas({ records: [] });
    const { result } = await hookWithPreview();
    await confirm(result);
    expect(savedQuarters()).toEqual([]);
    expect(result.current.undoResult).toMatchObject({ summarySkipped: true, summaryFailed: false });
  });

  it('tells the admin to run Summary Regeneration when the summary step fails after the undo', async () => {
    givenGas({ saved: false });
    const { result, refreshed } = await hookWithPreview();
    await confirm(result);
    expect(result.current.undoResult).toMatchObject({ deactivated: 143, summaryFailed: true });
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      expect.stringContaining('ประมวลผล Dashboard ใหม่'),
    );
    expect(refreshed()).toEqual(REFRESHED);
  });

  it('sends nothing when the admin cancels the preview', async () => {
    const { result } = await hookWithPreview();
    await act(async () => result.current.cancelUndo());
    expect(result.current.undoPreview).toBeNull();
    expect(result.current.undoFiscalYear).toBe('');
    expect(api.undoImport).not.toHaveBeenCalled();
  });

  it('a refused undo writes no summary, says why and shows what the server sees now', async () => {
    const { result, refreshed } = await hookWithPreview();
    const newer = { ...undoPreview, batch: writtenBatch };
    api.previewImportUndo.mockResolvedValue(newer);
    api.undoImport.mockRejectedValue(new ServerAnswerError('x', 'NEWER_IMPORT'));
    await confirm(result);

    expect(result.current.undoError).toMatch(/ย้อนการนำเข้าไม่สำเร็จ: มีการนำเข้าที่ใหม่กว่า/);
    expect(result.current.undoPreview).toEqual(newer);
    expect(result.current.undoResult).toBeNull();
    expect(savedQuarters()).toEqual([]);
    expect(refreshed()).toEqual([]);
    expect(result.current.isUndoing).toBe(false);
  });

  it.each([
    [new LostResponseError(), /ไม่ได้รับคำตอบจากเซิร์ฟเวอร์/],
    [new ServerAnswerError('x', 'TOO_MANY_IMPORT_REQUESTS'), /รอ 1 นาที/],
    [new ServerAnswerError('x', 'INTERNAL'), /เซิร์ฟเวอร์ขัดข้อง/],
  ])('a preview that fails says so: %s', async (error, text) => {
    api.previewImportUndo.mockRejectedValue(error);
    const { result } = await hookWithPreview();
    expect(result.current.undoPreview).toBeNull();
    expect(result.current.undoError).toMatch(/ตรวจสอบการนำเข้าล่าสุดไม่สำเร็จ/);
    expect(result.current.undoError).toMatch(text);
  });
});

describe('a Lost Response to the undo', () => {
  it('counts as undone when the Batch is undone, with the previewed counts, and is never sent again', async () => {
    const { result } = await hookWithPreview();
    api.undoImport.mockRejectedValue(new LostResponseError());
    api.previewImportUndo.mockResolvedValue(undoRefusedAs('ALREADY_UNDONE'));
    await confirm(result);

    expect(api.undoImport).toHaveBeenCalledTimes(1);
    expect(result.current.undoError).toBe('');
    expect(result.current.undoPreview).toBeNull();
    expect(result.current.undoResult).toMatchObject({ deactivated: 143, reactivated: 181 });
    expect(savedQuarters()).toHaveLength(5);
  });

  it('counts as undone when confirming again is refused because the first request undid it after all', async () => {
    const { result, refreshed } = await hookWithPreview();
    api.undoImport
      .mockRejectedValueOnce(new LostResponseError())
      .mockRejectedValueOnce(new ServerAnswerError('x', 'ALREADY_UNDONE'));
    await confirm(result); // the preview still says that it can be undone
    expect(savedQuarters()).toEqual([]);
    api.previewImportUndo.mockResolvedValue(undoRefusedAs('ALREADY_UNDONE'));
    await confirm(result);

    expect(result.current.undoError).toBe('');
    expect(result.current.undoResult).toMatchObject({ deactivated: 143, reactivated: 181 });
    expect(savedQuarters()).toHaveLength(5);
    expect(refreshed()).toEqual([...REFRESHED, ...REFRESHED]);
  });

  it('warns that the preview is of another Batch when a newer Import came meanwhile', async () => {
    const { result } = await hookWithPreview();
    api.undoImport.mockRejectedValue(new LostResponseError());
    const newer = { ...undoPreview, batch: writtenBatch };
    api.previewImportUndo.mockResolvedValue(newer);
    await confirm(result);
    expect(result.current.undoPreview).toEqual(newer);
    expect(result.current.undoError).toMatch(/ไม่ใช่การนำเข้าที่สั่งย้อน/);
    expect(result.current.undoError).not.toMatch(/ลองใหม่อีกครั้ง/);
  });

  it('does not take a newer Batch that was undone for this one', async () => {
    const { result } = await hookWithPreview();
    api.undoImport.mockRejectedValue(new LostResponseError());
    const other = { ...undoRefusedAs('ALREADY_UNDONE'), batch: writtenBatch };
    api.previewImportUndo.mockResolvedValue(other);
    await confirm(result);
    expect(result.current.undoResult).toBeNull();
    expect(result.current.undoPreview).toEqual(other);
  });

  it('keeps the preview when the Batch is not undone, so that it can be confirmed again', async () => {
    const { result, refreshed } = await hookWithPreview();
    api.undoImport.mockRejectedValueOnce(new LostResponseError());
    await confirm(result);
    expect(result.current.undoError).toMatch(/ไม่ได้รับคำตอบจากเซิร์ฟเวอร์/);
    expect(result.current.undoPreview).toEqual(undoPreview);
    expect(refreshed()).toEqual(REFRESHED); // Issue #217: the request may still run

    await confirm(result);
    expect(result.current.undoError).toBe('');
    expect(result.current.undoResult).toMatchObject({ deactivated: 143 });
  });

  it('says that the outcome is unknown when the preview is lost too', async () => {
    const { result } = await hookWithPreview();
    api.undoImport.mockRejectedValue(new LostResponseError());
    api.previewImportUndo.mockRejectedValue(new LostResponseError());
    await confirm(result);
    expect(result.current.undoError).toMatch(/อาจถูกย้อนแล้ว.*เลือกปีงบประมาณอีกครั้ง/);
    expect(result.current.undoPreview).toBeNull();
    expect(result.current.undoFiscalYear).toBe('');
    expect(result.current.undoResult).toBeNull();
  });
});
