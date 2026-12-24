// @vitest-environment jsdom
/**
 * Issue #235 — leaving the Rules Engine page with unsaved edits asks first, pinned across the
 * react-router upgrade.
 *
 * Seam: `VaccineRuleManager` on a route of its own beside another page, with its rules served from the
 * query cache and the API client mocked. Observations are which page the admin is on and what they are
 * asked. All fixtures are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { VaccineRuleManager } from './VaccineRuleManager';
import { AuthContext } from '../../../shared/contexts/AuthContext';
import { getCurrentFiscalYear } from '../../../shared/utils/dateUtils';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';

vi.mock('../../../shared/lib/api', () => ({
  fetchApi: vi.fn(async () => ({ data: {} })),
  fetchFiscalYears: vi.fn(async () => []),
}));
// jsdom has no ResizeObserver; the Radix Switch/Select in the rule form measure themselves with it.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const DRAFT_PROMPT = 'ยังไม่ได้บันทึกข้อมูล!';
const fiscalYear = getCurrentFiscalYear();
const rule = (rule_id: string, display_name: string, column: string): VaccineRule => ({
  rule_id,
  display_name,
  required_fields: [column],
  fiscal_year: fiscalYear,
  age_group: '1yr',
  view_type: 1,
  vaccine_group: 'X',
  hdc_code: '',
  logic_type: 'ALL',
  is_required_for_v2: true,
  is_active: true,
  target_age_months: 2,
  date_checks: { before_birth: true, allow_on_birth: false, same_day_pairs: [], ordered_pairs: [] },
});

const confirmDiscard = vi.fn<(message?: string) => boolean>();

function renderManager() {
  const client = new QueryClient();
  client.setQueryData(
    ['vaccineRules', fiscalYear, '1yr'],
    [rule('hbv1', 'HBV เข็ม 1', 'hbv1_date'), rule('dtp1', 'DTP เข็ม 1', 'dtp1_date')],
  );
  client.setQueryData(['availableYears'], [fiscalYear]);
  const auth = { user: { role: 'admin' } } as unknown as React.ContextType<typeof AuthContext>;
  const router = createMemoryRouter([
    { path: '/', element: <VaccineRuleManager /> },
    { path: '/other', element: <p>Other page</p> },
  ]);
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return {
    leave: () =>
      act(async () => {
        await router.navigate('/other');
      }),
  };
}

const editDraft = () => fireEvent.click(screen.getByRole('button', { name: 'ลบเกณฑ์ DTP เข็ม 1' }));
const typeInPopup = () => {
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มเกณฑ์' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('ชื่อแสดงผล (Display Name)'), {
    target: { value: 'HBV เข็มใหม่' },
  });
};
const onOtherPage = () => screen.queryByText('Other page') !== null;

beforeEach(() => {
  vi.stubGlobal('confirm', confirmDiscard);
});
afterEach(() => {
  cleanup();
  confirmDiscard.mockReset();
});

describe('leaving the Rules Engine page', () => {
  it('with nothing edited leaves without asking', async () => {
    const { leave } = renderManager();
    await leave();
    expect(onOtherPage()).toBe(true);
    expect(confirmDiscard).not.toHaveBeenCalled();
  });

  it('with an unsaved draft asks, stays on cancel, and asks again next time', async () => {
    const { leave } = renderManager();
    editDraft();

    await leave();
    expect(screen.getByText(DRAFT_PROMPT)).toBeTruthy();
    expect(onOtherPage()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก (อยู่หน้านี้ต่อ)' }));
    expect(screen.queryByText(DRAFT_PROMPT)).toBeNull();
    expect(screen.getByText('จะถูกลบ')).toBeTruthy();

    await leave();
    expect(screen.getByText(DRAFT_PROMPT)).toBeTruthy();
    expect(onOtherPage()).toBe(false);
  });

  it('with an unsaved draft leaves once the admin confirms', async () => {
    const { leave } = renderManager();
    editDraft();
    await leave();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'ยืนยันที่จะทิ้งการเปลี่ยนแปลง' }));
    });
    expect(onOtherPage()).toBe(true);
  });

  it.each([
    ['stays when the admin declines', false],
    ['leaves when the admin accepts', true],
  ])('with typing in the rule popup asks, and %s', async (_what, accept) => {
    confirmDiscard.mockReturnValue(accept);
    const { leave } = renderManager();
    typeInPopup();

    await leave();
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(onOtherPage()).toBe(accept);
  });

  it('with both a draft and typing in the popup, the popup asks', async () => {
    confirmDiscard.mockReturnValue(false);
    const { leave } = renderManager();
    editDraft();
    typeInPopup();

    await leave();
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(DRAFT_PROMPT)).toBeNull();
    expect(onOtherPage()).toBe(false);
  });
});
