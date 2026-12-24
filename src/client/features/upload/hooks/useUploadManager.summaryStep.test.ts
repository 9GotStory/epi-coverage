// @vitest-environment jsdom
/**
 * Issue #217 — once the Batch is written, a failing Dashboard Summary step is not a failed Import.
 *
 * Seam: `useUploadManager` with only external boundaries mocked (the API module, the file parser, `sonner`).
 * All records are synthetic.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import {
  parsedFile,
  safePreflight,
  syntheticRow,
  writtenBatch,
} from '../../../shared/test/importAnswers';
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

/** What an Import changes: records, the Fiscal Years that have any, and what is counted from them. */
const REFRESHED = [
  ['epiData'],
  ['availableYears'],
  ['dashboardSummaries'],
  ['dashboardSummariesMultiYear'],
  ['dashboardSummaryYears'],
];

async function importWith(saveSummary: () => unknown) {
  api.fetchApi.mockImplementation(async (action: string) =>
    action === 'getEpiData' ? { data: [syntheticRow] } : saveSummary(),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useUploadManager(), { wrapper });
  await act(async () => result.current.setFiscalYear('2569'));
  await act(() => result.current.handleDrop([new File(['x'], 'EPI-1YEAR.xlsx')]));
  await act(() => result.current.handleUpload());
  await act(() => result.current.confirmUpload());
  return { result, invalidate };
}

const networkError = () => {
  throw new TypeError('Failed to fetch');
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  parser.parseHdcFile.mockReset().mockResolvedValue(parsedFile);
  api.fetchApi.mockReset();
  api.preflightImport.mockReset().mockResolvedValue(safePreflight);
  api.confirmImport.mockReset().mockResolvedValue(writtenBatch);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each<[string, () => unknown]>([
  [
    'the server refuses the summary write',
    () => ({ data: { success: false, error: 'write failed' } }),
  ],
  ['the answer to the summary write is lost', networkError],
])(
  'when %s, the Import is a success with its counts, the summary is marked as failed and the queries refresh',
  async (_case, saveSummary) => {
    const { result, invalidate } = await importWith(saveSummary);

    expect(result.current.status).toBe('success');
    expect(result.current.errorMsg).toBe('');
    expect(result.current.summaryFailed).toBe(true);
    expect(result.current.summarySkipped).toBe(false);
    expect(result.current.results).toEqual({ inserted: 3, updated: 2, deactivated: 0 });
    expect(api.confirmImport).toHaveBeenCalledTimes(1);
    for (const queryKey of REFRESHED) expect(invalidate).toHaveBeenCalledWith({ queryKey });
  },
);

it('a summary step that works leaves the summary unmarked', async () => {
  const { result } = await importWith(() => ({ data: { success: true } }));
  expect(result.current.status).toBe('success');
  expect(result.current.summaryFailed).toBe(false);
});

it('starting over clears the failed-summary mark', async () => {
  const { result } = await importWith(networkError);
  expect(result.current.summaryFailed).toBe(true);
  await act(async () => result.current.handleReset());
  expect(result.current.summaryFailed).toBe(false);
});
