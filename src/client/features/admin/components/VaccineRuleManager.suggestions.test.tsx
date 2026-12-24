// @vitest-environment jsdom
/**
 * Issue #246 — the Auto actions of the Rules Engine page put what the Worker suggests into the draft.
 * Nothing is stored until staff review and save it.
 *
 * Seam: `VaccineRuleManager` over the real API client, with the Worker faked behind `fetch`. All
 * fixtures are synthetic.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { toast } from 'sonner';
import type { RuleSuggestion, StoredVaccineRule } from '@shared/vaccineRules';
import { VaccineRuleManager } from './VaccineRuleManager';
import { AuthContext } from '../../../shared/contexts/AuthContext';
import { getCurrentFiscalYear } from '../../../shared/utils/dateUtils';

const fiscalYear = getCurrentFiscalYear();
const noPairs = {
  before_birth: true,
  allow_on_birth: false,
  same_day_pairs: [],
  ordered_pairs: [],
};
const rule = (rule_id: string, column: string): StoredVaccineRule => ({
  rule_id,
  fiscal_year: fiscalYear,
  age_group: '1yr',
  view_type: 1,
  vaccine_group: 'X',
  display_name: rule_id,
  hdc_code: '010',
  required_fields: [column],
  logic_type: 'ALL',
  branch_alt_fields: [],
  is_required_for_v2: true,
  is_active: true,
  target_age_months: 1,
  date_checks: noPairs,
  note: '',
  metric_key: rule_id,
  born_on_or_after: '',
  born_before: '',
});
const pair = [{ field: 'dtp1_date', other_field: 'dtp2_date' }];
const withPair = { ...noPairs, same_day_pairs: pair, ordered_pairs: pair };

/** The Worker: what it suggests, and what it was asked. */
const worker = {
  suggest: (() => []) as () => RuleSuggestion[],
  refusal: null as Response | null,
  asked: [] as Pick<StoredVaccineRule, 'rule_id' | 'required_fields'>[][],
  saves: [] as StoredVaccineRule[][],
};

beforeEach(() => {
  Object.assign(worker, { suggest: () => [], refusal: null, asked: [], saves: [] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (url === '/api/vaccine-rules/suggestions') {
        expect(init?.method).toBe('POST');
        worker.asked.push(body.rules);
        return worker.refusal ?? Response.json({ suggestions: worker.suggest() });
      }
      expect(url).toBe(`/api/vaccine-rules/${fiscalYear}/1yr`);
      if (init?.method === 'PUT') {
        worker.saves.push(body.rules);
        return new Response(null, { status: 204 });
      }
      return Response.json({ rules: [rule('dtp1', 'dtp1_date'), rule('new', 'newvac1_date')] });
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
  vi.spyOn(toast, 'info');
  vi.spyOn(toast, 'error');
  vi.spyOn(console, 'error').mockImplementation(() => {});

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
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const choose = async (name: RegExp) => {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'เครื่องมือจัดการเกณฑ์' }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
};
const TARGET_AGES = /อัปเดตอายุเป้าหมาย/;
const DATE_CHECKS = /อัปเดตคู่เข็มตรวจวันที่/;
const draftBanner = () => screen.queryByText(/ที่ยังไม่ได้บันทึก \(Draft\)/);
const savedRules = async () => {
  await press('บันทึกการแก้ไขทั้งหมด (Batch Save)');
  await press('ยืนยันการบันทึก');
  await waitFor(() => expect(worker.saves).toHaveLength(1));
  return worker.saves[0]!;
};

it('puts the suggested Target Ages into the draft, and leaves a rule without one alone', async () => {
  worker.suggest = () => [
    { rule_id: 'dtp1', target_age_months: 2, date_checks: withPair },
    { rule_id: 'new', target_age_months: null, date_checks: withPair },
  ];

  await choose(TARGET_AGES);

  await waitFor(() => expect(draftBanner()).toBeTruthy());
  expect(worker.asked.map((rules) => rules.map((asked) => asked.rule_id))).toEqual([
    ['dtp1', 'new'],
  ]);
  expect(worker.saves).toEqual([]);
  const rules = await savedRules();
  expect(rules.map((saved) => saved.target_age_months)).toEqual([2, 1]);
  expect(rules.map((saved) => saved.date_checks)).toEqual([noPairs, noPairs]);
});

it('puts the suggested Vaccine Date Checks into the draft, and no Target Age', async () => {
  worker.suggest = () => [
    { rule_id: 'dtp1', target_age_months: 2, date_checks: withPair },
    { rule_id: 'new', target_age_months: null, date_checks: noPairs },
  ];

  await choose(DATE_CHECKS);

  await waitFor(() => expect(draftBanner()).toBeTruthy());
  expect(worker.saves).toEqual([]);
  const rules = await savedRules();
  expect(rules.map((saved) => saved.date_checks)).toEqual([withPair, noPairs]);
  expect(rules.map((saved) => saved.target_age_months)).toEqual([1, 1]);
});

it.each([
  ['Target Ages', TARGET_AGES],
  ['Vaccine Date Checks', DATE_CHECKS],
])('starts no draft when the rules have the suggested %s already', async (_what, action) => {
  worker.suggest = () => [
    { rule_id: 'dtp1', target_age_months: 1, date_checks: noPairs },
    { rule_id: 'new', target_age_months: 1, date_checks: noPairs },
  ];
  await choose(action);
  await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1));
  expect(draftBanner()).toBeNull();
});

it.each([
  ['Target Ages', TARGET_AGES],
  ['Vaccine Date Checks', DATE_CHECKS],
])('says why the %s could not be suggested, and starts no draft', async (_what, action) => {
  worker.refusal = Response.json(
    { error: { code: 'FORBIDDEN', message: 'synthetic refusal' } },
    { status: 403 },
  );
  await choose(action);
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('synthetic refusal')),
  );
  expect(draftBanner()).toBeNull();
});

it('fills the pairs of the open rule from the columns as they are in the form', async () => {
  worker.suggest = () => [{ rule_id: 'new', target_age_months: 4, date_checks: withPair }];
  await press('แก้ไขเกณฑ์ new');
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByPlaceholderText('เช่น rv21_date'), {
    target: { value: 'dtp2_date' },
  });

  fireEvent.click(dialog.getByRole('button', { name: 'แนะนำคู่เข็ม (Auto)' }));

  const valueOf = (label: string) => (dialog.getByLabelText(label) as HTMLSelectElement).value;
  await waitFor(() => expect(valueOf('ลำดับวันที่ฉีด 1 เข็มแรก')).toBe('dtp1_date'));
  expect(valueOf('ลำดับวันที่ฉีด 1 เข็มที่เปรียบเทียบ')).toBe('dtp2_date');
  expect(valueOf('ห้ามบันทึกวันเดียวกัน 1 เข็มแรก')).toBe('dtp1_date');
  expect(worker.asked.at(-1)!.map((asked) => [asked.rule_id, asked.required_fields])).toEqual([
    ['new', ['dtp2_date']],
    ['dtp1', ['dtp1_date']],
  ]);
});
