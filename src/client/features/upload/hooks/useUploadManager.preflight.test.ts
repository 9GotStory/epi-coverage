// @vitest-environment jsdom
/**
 * Issues #111, #136, #247 — the Worker examines the whole file first, and nothing is imported until the
 * administrator confirms what it found.
 *
 * Seam: `useUploadManager` with only external boundaries mocked (the API module, the file parser, `sonner`).
 * All records are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { ServerAnswerError } from '../../../shared/lib/api';
import {
  parsedFile,
  riskyPreflight,
  safePreflight,
  writtenBatch,
} from '../../../shared/test/importAnswers';
import { useUploadManager } from './useUploadManager';

const api = vi.hoisted(() => ({
  preflightImport: vi.fn(),
  confirmImport: vi.fn(),
}));
const parser = vi.hoisted(() => ({ parseHdcFile: vi.fn() }));
vi.mock('../../../shared/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));
vi.mock('@shared/import/parseHdcFile', () => parser);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let invalidate: MockInstance<QueryClient['invalidateQueries']>;
function renderManager() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useUploadManager(), { wrapper }).result;
}

type Manager = ReturnType<typeof renderManager>;
const chooseFile = (result: Manager) =>
  act(() => result.current.handleDrop([new File(['synthetic bytes'], 'EPI-1YEAR.xlsx')]));
const runPreflight = (result: Manager) => act(() => result.current.handleUpload());

async function preflighted() {
  const result = renderManager();
  await act(async () => result.current.setFiscalYear('2569'));
  await chooseFile(result);
  await runPreflight(result);
  return result;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  parser.parseHdcFile.mockReset().mockResolvedValue(parsedFile);
  api.preflightImport.mockReset().mockResolvedValue(safePreflight);
  api.confirmImport.mockReset().mockResolvedValue(writtenBatch);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Preflight before any import', () => {
  it('sends the whole file and imports nothing until the administrator confirms', async () => {
    api.preflightImport.mockResolvedValue(riskyPreflight);
    const result = await preflighted();

    expect(api.preflightImport).toHaveBeenCalledTimes(1);
    const [fiscalYear, ageGroup, mode, file] = api.preflightImport.mock.calls[0];
    expect([fiscalYear, ageGroup, mode]).toEqual([2569, '1yr', 'merge']);
    expect(file.name).toBe('EPI-1YEAR.xlsx');
    expect(await file.text()).toBe('synthetic bytes');
    expect(api.confirmImport).not.toHaveBeenCalled();
    expect(result.current.status).toBe('confirming');
    expect(result.current.preflight).toEqual(riskyPreflight);
  });

  it('confirms with the same file, the Preflight, the typed numbers and a reference of its own', async () => {
    api.preflightImport.mockResolvedValue(riskyPreflight);
    const result = await preflighted();
    const typed = { existing_children: '3', outside_cohort: '2' };
    await act(() => result.current.confirmUpload(typed));

    expect(api.confirmImport).toHaveBeenCalledTimes(1);
    expect(api.confirmImport).toHaveBeenCalledWith(2569, '1yr', expect.stringMatching(UUID), {
      file: api.preflightImport.mock.calls[0][3],
      preflight: riskyPreflight,
      typed,
    });
    expect(result.current.status).toBe('success');
    expect(result.current.results).toEqual({ inserted: 3, updated: 2, deactivated: 0 });
  });

  it('refreshes everything that an Import changes: records, their years and the summaries', async () => {
    const result = await preflighted();
    expect(invalidate).not.toHaveBeenCalled();
    await act(() => result.current.confirmUpload());
    for (const key of [
      ...['epiData', 'availableYears', 'dashboardSummaries'],
      ...['dashboardSummariesMultiYear', 'dashboardSummaryYears'],
    ])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
  });

  it('gives every Import another reference', async () => {
    const result = await preflighted();
    await act(() => result.current.confirmUpload());
    await act(async () => result.current.handleReset());
    await chooseFile(result);
    await runPreflight(result);
    await act(() => result.current.confirmUpload());
    const [first, second] = api.confirmImport.mock.calls.map(([, , reference]) => reference);
    expect(first).not.toBe(second);
  });

  it('cancelling imports nothing and keeps the file', async () => {
    const result = await preflighted();
    await act(async () => result.current.cancelPreflight());
    expect(api.confirmImport).not.toHaveBeenCalled();
    expect(result.current.preflight).toBeNull();
    expect(result.current.status).toBe('idle');
    expect(result.current.file?.name).toBe('EPI-1YEAR.xlsx');
  });

  it('shows why the Worker refuses the file', async () => {
    const reason = 'แถว 2: CID ต้องมี 13 ตำแหน่ง';
    api.preflightImport.mockRejectedValue(new ServerAnswerError(reason, 'INVALID_IMPORT_FILE'));
    const result = await preflighted();
    expect(result.current.status).toBe('error');
    expect(result.current.errorMsg).toBe(reason);
  });
});

describe('a confirmation that the Worker refuses imports nothing', () => {
  it.each([
    ['DIFFERENT_FILE', /ไฟล์ไม่ตรงกับไฟล์ที่ตรวจสอบ/],
    ['TYPED_NUMBER_MISMATCH', /ข้อมูลเดิมเปลี่ยนไป/],
    ['STALE_PREFLIGHT', /ข้อมูลเดิมเปลี่ยนไป/],
    ['INTERNAL', /ยังไม่ได้นำเข้าข้อมูล/],
  ])('after %s the file has to be examined again', async (code, text) => {
    api.confirmImport.mockRejectedValue(new ServerAnswerError('Synthetic refusal', code));
    const result = await preflighted();
    await act(() => result.current.confirmUpload());

    expect(api.confirmImport).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('error');
    expect(result.current.errorMsg).toMatch(text);
    expect(result.current.errorMsg).not.toContain('Synthetic refusal');
    expect(result.current.preflight).toBeNull();
    expect(result.current.file).not.toBeNull();
  });

  it('after too many requests the same confirmation can be sent again', async () => {
    const tooMany = new ServerAnswerError('x', 'TOO_MANY_IMPORT_REQUESTS');
    api.confirmImport.mockRejectedValueOnce(tooMany);
    const result = await preflighted();
    await act(() => result.current.confirmUpload());
    expect(result.current.status).toBe('confirming');
    expect(result.current.errorMsg).toMatch(/รอ/);

    await act(() => result.current.confirmUpload());
    expect(result.current.status).toBe('success');
    const [first, second] = api.confirmImport.mock.calls;
    expect(second).toEqual(first);
  });
});

describe('Issue #136 — no default Fiscal Year', () => {
  it('starts with no Fiscal Year and sends nothing to the server until one is chosen', async () => {
    const result = renderManager();
    expect(result.current.fiscalYear).toBe('');
    await chooseFile(result);
    await runPreflight(result);
    expect(api.preflightImport).not.toHaveBeenCalled();
  });

  it('keeps the chosen Fiscal Year after an import so the next file of the round uses it', async () => {
    const result = await preflighted();
    await act(() => result.current.confirmUpload());
    await act(async () => result.current.handleReset());
    expect(result.current.file).toBeNull();
    expect(result.current.fiscalYear).toBe('2569');
  });
});
