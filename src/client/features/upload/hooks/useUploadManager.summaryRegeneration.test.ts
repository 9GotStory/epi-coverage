// @vitest-environment jsdom
/**
 * Issues #134, #252 — Summary Regeneration on the Upload page: one request for the chosen Fiscal Year, and
 * a message that names the Age Groups without data. The numbers are the Worker's (summaries.test.ts).
 *
 * Seam: `useUploadManager` with only external boundaries mocked (the API module, `sonner`); the real errors
 * of the API module are kept.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { LostResponseError, ServerAnswerError } from '../../../shared/lib/api';
import { useUploadManager } from './useUploadManager';

const api = vi.hoisted(() => ({ regenerateSummaries: vi.fn() }));
vi.mock('../../../shared/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const REFRESHED = ['dashboardSummaries', 'dashboardSummariesMultiYear', 'dashboardSummaryYears'];

async function regenerate(year = '2569') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useUploadManager(), { wrapper });
  await act(async () => result.current.setFiscalYear(year));
  await act(() => result.current.handleSyncAll());
  expect(result.current.isSyncing).toBe(false);
  return invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
}

/** Every message shown, as `[kind, text]`. */
const messages = () =>
  (['success', 'warning', 'error'] as const).flatMap((kind) =>
    vi.mocked(toast[kind]).mock.calls.map(([text]) => [kind, text]),
  );

const answers = (age_groups: string[]) =>
  api.regenerateSummaries.mockResolvedValue({
    fiscal_year: 2569,
    age_groups,
    computed_at: '2025-12-09T18:30:00.000Z',
  });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  api.regenerateSummaries.mockReset();
  for (const kind of ['success', 'warning', 'error'] as const) vi.mocked(toast[kind]).mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Summary Regeneration', () => {
  it('asks for the chosen Fiscal Year once and refreshes what shows summaries', async () => {
    answers(['1yr', '2yr', '3yr', '5yr']);
    expect(await regenerate()).toEqual(REFRESHED);
    expect(api.regenerateSummaries.mock.calls).toEqual([[2569]]);
    expect(messages()).toEqual([['success', expect.any(String)]]);
  });

  it('sends nothing until a Fiscal Year is chosen (Issue #136)', async () => {
    expect(await regenerate('')).toEqual([]);
    expect(api.regenerateSummaries).not.toHaveBeenCalled();
  });

  it.each([
    [['1yr', '2yr', '3yr'], '3 กลุ่มอายุ · เด็ก 5 ปี ไม่มีข้อมูลปีนี้ จึงไม่มีสรุป'],
    [['2yr'], '1 กลุ่มอายุ · เด็ก 1 ปี, เด็ก 3 ปี, เด็ก 5 ปี ไม่มีข้อมูลปีนี้ จึงไม่มีสรุป'],
  ])('names the Age Groups without data when only %j have any', async (ageGroups, text) => {
    answers(ageGroups);
    await regenerate();
    expect(messages()).toEqual([['warning', `ประมวลผลปีงบประมาณ 2569 แล้ว ${text}`]]);
  });

  it('#115: a year without any data is no success, and its removed summaries leave the pages', async () => {
    answers([]);
    expect(await regenerate()).toEqual(REFRESHED);
    expect(messages()).toEqual([
      ['error', 'ไม่มีข้อมูลปีงบประมาณ 2569 ในทุกกลุ่มอายุ — ปีนี้จึงไม่มีสรุป Dashboard'],
    ]);
  });

  it('a refusal says that the summaries are the old ones, without the text of the server', async () => {
    api.regenerateSummaries.mockRejectedValue(new ServerAnswerError('Synthetic', 'INTERNAL'));
    expect(await regenerate()).toEqual([]);
    expect(messages()).toEqual([['error', expect.stringMatching(/ไม่สำเร็จ.*ยังเป็นชุดเดิม/)]]);
  });

  it('after a Lost Response the summaries may be new, so the pages are refreshed', async () => {
    api.regenerateSummaries.mockRejectedValue(new LostResponseError());
    expect(await regenerate()).toEqual(REFRESHED);
    expect(messages()).toEqual([['error', expect.stringMatching(/อาจประมวลผลแล้ว/)]]);
  });
});
