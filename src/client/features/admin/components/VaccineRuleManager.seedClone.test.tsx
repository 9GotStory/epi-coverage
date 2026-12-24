// @vitest-environment jsdom
/**
 * Issue #243 — the Rules Engine page reads the rules of a Fiscal Year from the Worker, seeds the
 * defaults, restores them and clones the year before, and shows the outcome after a Lost Response
 * (CONTEXT.md §50).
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
const rule = (display_name: string): StoredVaccineRule => ({
  rule_id: `id of ${display_name}`,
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
  metric_key: `id of ${display_name}`,
  born_on_or_after: '',
  born_before: '',
});

const conflict = () =>
  Response.json({ error: { code: 'RULES_EXIST', message: 'synthetic refusal' } }, { status: 409 });

/** The Worker: its rules, and how it answers the next change. */
const worker = {
  rules: [] as StoredVaccineRule[],
  afterChange: [] as StoredVaccineRule[],
  answer: (): Response => new Response(null, { status: 204 }),
  changes: [] as { url: string; body: unknown }[],
};

beforeEach(() => {
  Object.assign(worker, {
    rules: [],
    afterChange: [],
    answer: () => new Response(null, { status: 204 }),
    changes: [],
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        worker.changes.push({ url, body: JSON.parse(String(init.body)) });
        worker.rules = worker.afterChange;
        return worker.answer();
      }
      expect(url).toBe(`/api/vaccine-rules/${fiscalYear}/1yr`);
      return Response.json({ rules: worker.rules });
    }),
  );
  vi.stubGlobal('confirm', () => true);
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

function renderManager(role = 'admin') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['availableYears'], [fiscalYear]);
  const auth = { user: { role } } as unknown as React.ContextType<typeof AuthContext>;
  const router = createMemoryRouter([{ path: '/', element: <VaccineRuleManager /> }]);
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const restoreDefaults = async () => {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'เครื่องมือจัดการเกณฑ์' }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: /คืนค่าเริ่มต้น/ }));
};

it('seeds a year without rules and shows them', async () => {
  worker.afterChange = [rule('เกณฑ์เริ่มต้น')];
  renderManager();

  await press('สร้างเกณฑ์เริ่มต้น (Default Rules)');

  expect(await screen.findByText('เกณฑ์เริ่มต้น')).toBeTruthy();
  expect(worker.changes).toEqual([
    { url: `/api/vaccine-rules/${fiscalYear}/defaults`, body: { replace: false } },
  ]);
  expect(toast.success).toHaveBeenCalledTimes(1);
});

it('clones the year before and shows the copies', async () => {
  worker.afterChange = [rule('เกณฑ์จากปีก่อน')];
  renderManager();

  await press(`คัดลอกเกณฑ์จากปี ${fiscalYear - 1}`);

  expect(await screen.findByText('เกณฑ์จากปีก่อน')).toBeTruthy();
  expect(worker.changes).toEqual([
    { url: `/api/vaccine-rules/${fiscalYear}/clone`, body: { from: fiscalYear - 1 } },
  ]);
  expect(toast.success).toHaveBeenCalledTimes(1);
});

it('restores the defaults of a year that has rules, and drops the unsaved draft', async () => {
  worker.rules = [rule('BCG เดิม'), rule('DTP เดิม')];
  worker.afterChange = [rule('เกณฑ์เริ่มต้น')];
  renderManager();
  await press('ลบเกณฑ์ DTP เดิม');
  expect(screen.getByText('จะถูกลบ')).toBeTruthy();

  await restoreDefaults();

  expect(await screen.findByText('เกณฑ์เริ่มต้น')).toBeTruthy();
  expect(screen.queryByText('DTP เดิม')).toBeNull();
  expect(screen.queryByText(/ที่ยังไม่ได้บันทึก \(Draft\)/)).toBeNull();
  expect(worker.changes).toEqual([
    { url: `/api/vaccine-rules/${fiscalYear}/defaults`, body: { replace: true } },
  ]);
});

it.each([
  ['the network fails', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['the answer is not the Worker’s', () => new Response('<html>502</html>', { status: 502 })],
])('after a Lost Response (%s) says so and shows what the server has', async (_what, answer) => {
  worker.answer = answer as () => Response;
  worker.afterChange = [rule('เกณฑ์เริ่มต้น')];
  renderManager();

  await press('สร้างเกณฑ์เริ่มต้น (Default Rules)');

  expect(await screen.findByText('เกณฑ์เริ่มต้น')).toBeTruthy();
  expect(toast.error).toHaveBeenCalledWith(LOST_RESPONSE_MESSAGE);
  expect(toast.success).not.toHaveBeenCalled();
});

it('after a Lost Response to a restore shows the rules the server has, not the draft', async () => {
  worker.rules = [rule('BCG เดิม'), rule('DTP เดิม')];
  worker.answer = (() => Promise.reject(new TypeError('Failed to fetch'))) as never;
  worker.afterChange = [rule('เกณฑ์เริ่มต้น')];
  renderManager();
  await press('ลบเกณฑ์ DTP เดิม');
  // Only an edited rule puts the whole set into the draft; a deletion is a mark beside it
  await press('แก้ไขเกณฑ์ BCG เดิม');
  await press('ตกลง (บันทึกฉบับร่าง)');

  await restoreDefaults();

  expect(await screen.findByText('เกณฑ์เริ่มต้น')).toBeTruthy();
  expect(screen.queryByText('BCG เดิม')).toBeNull();
});

it('a refusal is shown with the rules that made the server refuse', async () => {
  worker.answer = conflict;
  worker.afterChange = [rule('ของผู้ดูแลอีกคน')];
  renderManager();
  await press('สร้างเกณฑ์เริ่มต้น (Default Rules)');
  expect(await screen.findByText('ของผู้ดูแลอีกคน')).toBeTruthy();
  expect(toast.error).toHaveBeenCalledWith('synthetic refusal');
});

it('a refused restore keeps the draft', async () => {
  worker.rules = worker.afterChange = [rule('BCG เดิม'), rule('DTP เดิม')];
  worker.answer = () =>
    Response.json({ error: { code: 'FORBIDDEN', message: 'synthetic' } }, { status: 403 });
  renderManager();
  await press('ลบเกณฑ์ DTP เดิม');

  await restoreDefaults();

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('synthetic'));
  expect(screen.getByText('จะถูกลบ')).toBeTruthy();
});

it('says that the rules could not be read, and offers no seed over rules it cannot see', async () => {
  vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
  renderManager();
  expect(await screen.findByText(LOST_RESPONSE_MESSAGE)).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('button', { name: /สร้างเกณฑ์เริ่มต้น/ })).toBeNull());
});

it('offers a User who is no administrator neither seeding nor cloning', async () => {
  renderManager('user');
  expect(await screen.findByText(/กรุณาติดต่อผู้ดูแลระบบ/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /คัดลอกเกณฑ์/ })).toBeNull();
});
