// @vitest-environment jsdom
/**
 * Issues #156, #217, #247 — when the answer to a confirmation is a Lost Response (CONTEXT.md §50), the
 * upload screen sends the same command reference again: the Worker then answers with the original outcome
 * and never imports twice.
 *
 * Seam: `useUploadManager` with only external boundaries mocked (the API module, the file parser, `sonner`);
 * the real `LostResponseError` is kept. All records are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { LostResponseError, ServerAnswerError } from '../../../shared/lib/api';
import { parsedFile, safePreflight, writtenBatch } from '../../../shared/test/importAnswers';
import { useUploadManager } from './useUploadManager';

const api = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  preflightImport: vi.fn(),
  confirmImport: vi.fn(),
}));
const parser = vi.hoisted(() => ({ parseHdcFile: vi.fn() }));
vi.mock('../../../shared/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
  fetchVaccineRules: async () => [],
}));
vi.mock('@shared/import/parseHdcFile', () => parser);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

async function confirmed() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useUploadManager(), { wrapper });
  await act(async () => result.current.setFiscalYear('2569'));
  await act(() => result.current.handleDrop([new File(['x'], 'EPI-1YEAR.xlsx')]));
  await act(() => result.current.handleUpload());
  await act(() => result.current.confirmUpload());
  return result;
}

const lost = () => new LostResponseError();

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  parser.parseHdcFile.mockReset().mockResolvedValue(parsedFile);
  api.fetchApi.mockReset().mockResolvedValue({ data: [] });
  api.preflightImport.mockReset().mockResolvedValue(safePreflight);
  api.confirmImport.mockReset().mockResolvedValue(writtenBatch);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a Lost Response to the confirmation', () => {
  it('sends the same confirmation once more and finishes with the counts of the original outcome', async () => {
    api.confirmImport.mockRejectedValueOnce(lost());
    const result = await confirmed();

    expect(api.confirmImport).toHaveBeenCalledTimes(2);
    const [first, second] = api.confirmImport.mock.calls;
    expect(second).toEqual(first);
    expect(result.current.status).toBe('success');
    expect(result.current.results).toEqual({ inserted: 3, updated: 2, deactivated: 0 });
  });

  it('when that is lost too, keeps the confirmation, and pressing it again uses the same reference', async () => {
    api.confirmImport.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
    const result = await confirmed();

    expect(api.confirmImport).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('confirming');
    expect(result.current.preflight).toEqual(safePreflight);
    expect(result.current.errorMsg).toMatch(/ไม่ได้รับคำตอบจากเซิร์ฟเวอร์.*ไม่นำเข้าซ้ำ/);
    expect(api.fetchApi).not.toHaveBeenCalled();

    await act(() => result.current.confirmUpload());
    const references = api.confirmImport.mock.calls.map(([, , reference]) => reference);
    expect(new Set(references).size).toBe(1);
    expect(result.current.status).toBe('success');
  });

  it('a refusal of the second attempt is the outcome', async () => {
    api.confirmImport
      .mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(new ServerAnswerError('x', 'CHANGED_MEANWHILE'));
    const result = await confirmed();
    expect(api.confirmImport).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('error');
  });
});

it('a Lost Response to the Preflight says that nothing was imported', async () => {
  api.preflightImport.mockRejectedValue(lost());
  const result = await confirmed();
  expect(api.preflightImport).toHaveBeenCalledTimes(1);
  expect(api.confirmImport).not.toHaveBeenCalled();
  expect(result.current.status).toBe('error');
  expect(result.current.errorMsg).toMatch(/ยังไม่ได้นำเข้าข้อมูล/);
});
