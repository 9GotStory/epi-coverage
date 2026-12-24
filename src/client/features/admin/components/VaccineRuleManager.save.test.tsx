// @vitest-environment jsdom
/**
 * Issue #244 — the Rules Engine page saves its draft through the Worker: the whole rule set and the
 * rules to delete in one request. After a Lost Response (CONTEXT.md §50) it reads the rules again to
 * find out whether the save ran.
 *
 * Seam: `VaccineRuleManager` over the real API client, with the Worker faked behind `fetch`. All
 * fixtures are synthetic.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { toast } from 'sonner';
import type { StoredVaccineRule } from '@shared/vaccineRules';
import { VaccineRuleManager } from './VaccineRuleManager';
import { AuthContext } from '../../../shared/contexts/AuthContext';
import { LOST_RESPONSE_MESSAGE } from '../../../shared/lib/api';
import { getCurrentFiscalYear } from '../../../shared/utils/dateUtils';

const fiscalYear = getCurrentFiscalYear();
const URL = `/api/vaccine-rules/${fiscalYear}/1yr`;
// Without a Target Age and Vaccine Date Checks, which the rule form then fills in
const rule = (rule_id: string, display_name: string): StoredVaccineRule => ({
  rule_id,
  fiscal_year: fiscalYear,
  age_group: '1yr',
  view_type: 1,
  vaccine_group: 'X',
  display_name,
  hdc_code: '010',
  required_fields: ['bcg_date'],
  logic_type: 'ALL',
  branch_alt_fields: [],
  is_required_for_v2: true,
  is_active: true,
  note: '',
  metric_key: `metric of ${rule_id}`,
  born_on_or_after: '',
  born_before: '',
});

type Save = { rules: StoredVaccineRule[]; deleted_rule_ids: string[] };
const saved = () => new Response(null, { status: 204 });
const noAnswer = () => {
  throw new TypeError('Failed to fetch');
};

/** The Worker: its rules, whether the next save runs, and how it answers. */
const worker = {
  rules: [] as StoredVaccineRule[],
  runs: true,
  answer: saved as () => Response,
  saves: [] as Save[],
};

beforeEach(() => {
  const rules = [rule('bcg', 'BCG'), rule('dtp', 'DTP เข็ม 1'), rule('opv', 'OPV เข็ม 1')];
  Object.assign(worker, { rules, runs: true, answer: saved, saves: [] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(URL);
      if (init?.method !== 'PUT') return Response.json({ rules: worker.rules });
      const save = JSON.parse(String(init.body)) as Save;
      worker.saves.push(save);
      if (worker.runs) worker.rules = save.rules;
      return worker.answer();
    }),
  );
  // jsdom has no ResizeObserver; the Radix Switch/Select in the rule form measure themselves with it.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(toast, 'success');
  vi.spyOn(toast, 'error');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const draftBanner = () => screen.queryByText(/ที่ยังไม่ได้บันทึก \(Draft\)/);
const review = () => screen.queryByText('ยืนยันการบันทึกการเปลี่ยนแปลง');

/** Renames BCG, deletes OPV and confirms the save. */
async function editAndSave() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['availableYears'], [fiscalYear]);
  const auth = { user: { role: 'admin' } } as unknown as React.ContextType<typeof AuthContext>;
  const router = createMemoryRouter([{ path: '/', element: <VaccineRuleManager /> }]);
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  await press('แก้ไขเกณฑ์ BCG');
  fireEvent.change(screen.getByLabelText('ชื่อแสดงผล (Display Name)'), {
    target: { value: 'BCG แรกเกิด' },
  });
  await press('ตกลง (บันทึกฉบับร่าง)');
  await press('ลบเกณฑ์ OPV เข็ม 1');
  await press('บันทึกการแก้ไขทั้งหมด (Batch Save)');
  await press('ยืนยันการบันทึก');
}

it('sends the whole rule set and names the deleted rule, then shows what is stored', async () => {
  await editAndSave();

  expect(await screen.findByText('บันทึกข้อมูลกฎสำเร็จแล้ว!')).toBeTruthy();
  expect(worker.saves).toHaveLength(1);
  const [{ rules, deleted_rule_ids }] = worker.saves as [Save];
  expect(rules.map((r) => [r.rule_id, r.display_name, r.metric_key])).toEqual([
    ['bcg', 'BCG แรกเกิด', 'metric of bcg'],
    ['dtp', 'DTP เข็ม 1', 'metric of dtp'],
  ]);
  expect(deleted_rule_ids).toEqual(['opv']);
  expect(await screen.findByText('BCG แรกเกิด')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('OPV เข็ม 1')).toBeNull());
  expect(draftBanner()).toBeNull();
  expect(review()).toBeNull();
  expect(toast.error).not.toHaveBeenCalled();
});

it('shows why a save was refused and keeps the draft', async () => {
  worker.runs = false;
  worker.answer = () =>
    Response.json(
      { error: { code: 'RULES_CHANGED', message: 'synthetic refusal' } },
      { status: 409 },
    );

  await editAndSave();

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('synthetic refusal'));
  expect(draftBanner()).toBeTruthy();
  expect(screen.queryByText('บันทึกข้อมูลกฎสำเร็จแล้ว!')).toBeNull();
});

it('after a Lost Response to a save that ran, finds the rules stored and says so', async () => {
  worker.answer = noAnswer;

  await editAndSave();

  expect(await screen.findByText('บันทึกข้อมูลกฎสำเร็จแล้ว!')).toBeTruthy();
  expect(draftBanner()).toBeNull();
  expect(review()).toBeNull();
  expect(toast.error).not.toHaveBeenCalled();
});

it('after a Lost Response to a save that never ran, says so and keeps the draft to save again', async () => {
  worker.runs = false;
  worker.answer = noAnswer;

  await editAndSave();

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(LOST_RESPONSE_MESSAGE));
  expect(draftBanner()).toBeTruthy();

  Object.assign(worker, { runs: true, answer: saved });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'ยืนยันการบันทึก' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  await press('ยืนยันการบันทึก');
  expect(await screen.findByText('บันทึกข้อมูลกฎสำเร็จแล้ว!')).toBeTruthy();
  expect(worker.saves[1]).toEqual(worker.saves[0]);
});
