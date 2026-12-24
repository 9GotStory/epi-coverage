/** @vitest-environment jsdom */
/**
 * Dashboard FY selection, missing-summary, and real-zero regression contracts.
 * Only synthetic, aggregate fixtures. The current fiscal year comes from the
 * application's clock authority, not from the latest available annual snapshot.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { AuthContext } from '../shared/contexts/AuthContext';
import { Dashboard } from './Dashboard';
import { getCurrentFiscalYear } from '../shared/utils/dateUtils';
import type { DashboardSummaryRow } from '../shared/types/dashboardSummary';
import { goal } from '../shared/testing/coverageGoal';

vi.mock('../shared/lib/api', () => ({
  fetchDashboardSummaries: vi.fn(async () => {
    throw new Error('Unexpected network call in Dashboard contract test');
  }),
  fetchDashboardSummaryYears: vi.fn(async () => {
    throw new Error('Unexpected network call in Dashboard contract test');
  }),
  fetchCoverageGoals: vi.fn(async () => {
    throw new Error('Unexpected network call in Dashboard contract test');
  }),
}));

// Exercise real Dashboard state + QueryClient; native selects simplify Radix popover interactions.
vi.mock('../shared/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
    disabled,
  }: {
    value?: string;
    onValueChange?: (value: string) => void;
    children?: ReactNode;
    disabled?: boolean;
  }) => (
    <select
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => onValueChange?.(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectTrigger: ({ children }: { children?: ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children?: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children?: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

const currentYear = getCurrentFiscalYear();
// /dashboard is public; these contracts run signed out (Issue #200 covers the signed-in Facility Breakdown).
const signedOut = { user: null } as unknown as React.ContextType<typeof AuthContext>;
const previousYear = currentYear - 1;
const earlierYear = currentYear - 2;

const makeRow = (
  table: string,
  year: number,
  total: number,
  coverage = 60,
  extra?: Partial<NonNullable<DashboardSummaryRow['summaryData']>>,
): DashboardSummaryRow => ({
  targetTable: table as DashboardSummaryRow['targetTable'],
  fiscalYear: year,
  updated_at: '2026-09-23T05:00:00.000Z',
  summaryData: {
    total,
    view1PassedDoses: total,
    view1TotalDoses: total,
    view1Coverage: coverage,
    view1Breakdown: [],
    view2Passed: coverage === 0 ? 0 : total,
    view2Coverage: coverage,
    view2Breakdown: [],
    facilityBreakdownV1: [],
    facilityBreakdownV2: [],
    ...extra,
  },
});

const yearTables = {
  Epi_1_Year: [earlierYear, previousYear],
  Epi_2_Year: [previousYear],
  Epi_3_Year: [previousYear],
  Epi_5_Year: [previousYear],
  unrelated_table: [3000],
};

function renderDashboard(
  tables: Record<string, number[]>,
  summaries: Record<string, DashboardSummaryRow[]> = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['dashboardSummaryYears'], tables);
  client.setQueryData(
    ['coverageGoals'],
    [
      goal({ fiscal_year: currentYear, view: 2, percent: 93 }),
      goal({ fiscal_year: previousYear, view: 2, percent: 91 }),
      goal({ fiscal_year: earlierYear, view: 2, percent: 81 }),
    ],
  );
  // A resolved API read with no summary returns [] (not a query still loading).
  client.setQueryData(['dashboardSummaries', currentYear, 'all'], []);
  for (const [key, rows] of Object.entries(summaries)) {
    const [year, quarter] = key.split(':');
    client.setQueryData(['dashboardSummaries', Number(year), quarter], rows);
  }
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={signedOut}>
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe('Dashboard fiscal-year selection', () => {
  it('defaults to the current fiscal year even when only historical summaries exist', () => {
    renderDashboard(yearTables, {
      [`${previousYear}:all`]: [makeRow('Epi_1_Year', previousYear, 19)],
    });
    const [yearSelect] = screen.getAllByRole('combobox');
    expect((yearSelect as HTMLSelectElement).value).toBe(String(currentYear));
    expect(
      screen.getByText(new RegExp(`สรุปผลการประเมินวัคซีน ปีงบประมาณ ${currentYear}`)),
    ).toBeTruthy();
    expect(within(yearSelect).getByRole('option', { name: String(currentYear) })).toBeTruthy();
    expect(within(yearSelect).getByRole('option', { name: String(previousYear) })).toBeTruthy();
    expect(within(yearSelect).queryByRole('option', { name: '3000' })).toBeNull();
    const age1 = screen.getByText('ภาพรวมเด็กอายุครบ 1 ปี').closest('section')!;
    expect(within(age1).getByText(`ยังไม่มีข้อมูลสรุปปีงบประมาณ ${currentYear}`)).toBeTruthy();
    expect(within(age1).queryByText('0.00')).toBeNull();
  });

  it('allows past-year selection, year-specific targets, quarter reset and return to current year', () => {
    renderDashboard(yearTables, {
      [`${currentYear}:all`]: [makeRow('Epi_1_Year', currentYear, 23)],
      [`${currentYear}:2`]: [makeRow('Epi_1_Year', currentYear, 2)],
      [`${previousYear}:all`]: [makeRow('Epi_1_Year', previousYear, 19)],
    });
    const [yearSelect, quarterSelect] = screen.getAllByRole('combobox');
    expect((yearSelect as HTMLSelectElement).value).toBe(String(currentYear));
    expect(screen.getByText('เป้าหมาย: 93% ขึ้นไป')).toBeTruthy();
    fireEvent.change(quarterSelect, { target: { value: '2' } });
    expect((quarterSelect as HTMLSelectElement).value).toBe('2');
    fireEvent.change(yearSelect, { target: { value: String(previousYear) } });
    expect((yearSelect as HTMLSelectElement).value).toBe(String(previousYear));
    expect((quarterSelect as HTMLSelectElement).value).toBe('all');
    const age1 = screen.getByText('ภาพรวมเด็กอายุครบ 1 ปี').closest('section')!;
    expect(within(age1).getAllByText('19').length).toBeGreaterThan(0);
    expect(within(age1).getByText('เป้าหมาย: 91% ขึ้นไป')).toBeTruthy();
    fireEvent.change(yearSelect, { target: { value: String(currentYear) } });
    expect((yearSelect as HTMLSelectElement).value).toBe(String(currentYear));
    expect(within(age1).getAllByText('23').length).toBeGreaterThan(0);
  });

  it('distinguishes missing summary from an actual stored zero in the current year', () => {
    renderDashboard(yearTables, {
      [`${currentYear}:all`]: [makeRow('Epi_1_Year', currentYear, 10, 0)],
    });
    const age1 = screen.getByText('ภาพรวมเด็กอายุครบ 1 ปี').closest('section')!;
    const age2 = screen.getByText('ภาพรวมเด็กอายุครบ 2 ปี').closest('section')!;
    expect(within(age1).getAllByText('0.00').length).toBeGreaterThan(0);
    expect(within(age2).getByText(`ยังไม่มีข้อมูลสรุปปีงบประมาณ ${currentYear}`)).toBeTruthy();
    expect(within(age2).queryByText('0.00')).toBeNull();
  });

  // Issue #79: a current-contract summary where NO child is evaluable yet (whole cohort
  // pending, view2ApplicableTotal = 0) must render the "not evaluable" em dash on the
  // View 2 headline — never a measured-looking 0.00% (docs/features.md §3.5/§3.7). The
  // case above stays distinct: that legacy-style row omits view2ApplicableTotal entirely,
  // so its stored number keeps rendering.
  it('renders the em dash, never 0.00%, for View 2 when the applicable denominator is zero (Issue #79)', () => {
    renderDashboard(yearTables, {
      [`${currentYear}:all`]: [
        makeRow('Epi_1_Year', currentYear, 15, 0, {
          view1Coverage: 60,
          view2ApplicableTotal: 0,
          view2PendingCount: 15,
        }),
      ],
    });
    const age1 = screen.getByText('ภาพรวมเด็กอายุครบ 1 ปี').closest('section')!;
    expect(within(age1).getAllByText('ยังประเมินไม่ได้').length).toBeGreaterThan(0);
    expect(within(age1).getAllByText('—').length).toBeGreaterThan(0);
    expect(within(age1).queryByText('0.00')).toBeNull();
  });

  it('offers the current FY and a no-data state when no annual years exist', () => {
    renderDashboard({});
    const [yearSelect] = screen.getAllByRole('combobox');
    expect((yearSelect as HTMLSelectElement).value).toBe(String(currentYear));
    expect(within(yearSelect).getAllByRole('option')).toHaveLength(1);
    expect(screen.getAllByText(`ยังไม่มีข้อมูลสรุปปีงบประมาณ ${currentYear}`)).toHaveLength(4);
    expect(screen.queryByText('ยังไม่มีข้อมูลสรุปปีงบประมาณใด')).toBeNull();
  });

  it('reads a current-year snapshot even if it is absent from the annual-year options', () => {
    renderDashboard(
      {},
      {
        [`${currentYear}:all`]: [makeRow('Epi_1_Year', currentYear, 17)],
      },
    );
    const age1 = screen.getByText('ภาพรวมเด็กอายุครบ 1 ปี').closest('section')!;
    expect(within(age1).getAllByText('17').length).toBeGreaterThan(0);
  });
});
