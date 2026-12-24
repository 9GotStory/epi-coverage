/**
 * Issue #23 RED contracts — Dashboard "ยังไม่ผ่านเกณฑ์" correctness.
 *
 * Current behavior (the defect): Dashboard.tsx renders the View 2 missed count as
 * `summary.total - summary.view2Passed` — the COHORT total minus passed — while
 * `view2Coverage` is computed over the *applicable* denominator. That mixes two
 * populations on one card.
 *
 * Ticket #23 contract:
 *   - I1: for a current-contract summary (with `view2ApplicableTotal`), the
 *     missed/failed value shown must be `view2ApplicableTotal - view2Passed`
 *     (e.g. 7 - 5 = 2), never `total - view2Passed` (10 - 5 = 5).
 *   - I2: for a legacy summary lacking the denominator fields, the value must be
 *     unavailable (e.g. `—` or repository-consistent wording) — never derived as
 *     `total - view2Passed`.
 *
 * Seam: the real `Dashboard` page rendered with a seeded QueryClient (repo
 * convention) — behavior observed from rendered markup, not source text.
 * All fixtures are synthetic aggregate summaries.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { AuthContext } from '../shared/contexts/AuthContext';
import { Dashboard } from './Dashboard';
import { getCurrentFiscalYear } from '../shared/utils/dateUtils';
import type { DashboardSummaryData, DashboardSummaryRow } from '../shared/types/dashboardSummary';

vi.mock('../shared/lib/api', () => ({
  fetchDashboardSummaries: vi.fn(async () => {
    throw new Error('network is disabled in Dashboard contract tests');
  }),
  fetchDashboardSummaryYears: vi.fn(async () => {
    throw new Error('network is disabled in Dashboard contract tests');
  }),
  fetchCoverageGoals: vi.fn(async () => {
    throw new Error('network is disabled in Dashboard contract tests');
  }),
}));

const currentYear = getCurrentFiscalYear();
// /dashboard is public; these contracts run signed out (Issue #200 covers the signed-in Facility Breakdown).
const signedOut = { user: null } as unknown as React.ContextType<typeof AuthContext>;

/** Capture the rendered "ยังไม่ผ่านเกณฑ์" values, one per age-group section (JSX order: 1ปี, 2ปี, 3ปี, 5ปี). */
const missedValuesFrom = (html: string): string[] =>
  [...html.matchAll(/ยังไม่ผ่านเกณฑ์\s*<strong[^>]*>([^<]+)<\/strong>/g)].map((match) =>
    match[1].trim(),
  );

const renderDashboardWith = (summaryData: DashboardSummaryData): string => {
  const client = new QueryClient();
  const row: DashboardSummaryRow = {
    targetTable: 'Epi_1_Year',
    fiscalYear: currentYear,
    summaryData,
    updated_at: '2026-09-01T00:00:00.000Z',
  };
  client.setQueryData(['dashboardSummaryYears'], { Epi_1_Year: [currentYear] });
  client.setQueryData(['dashboardSummaries', currentYear, 'all'], [row]);
  client.setQueryData(['coverageGoals'], []);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={signedOut}>
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
};

/** Field set both summary generations provide (synthetic, View 1 neutral). */
const baseSummary = {
  total: 10,
  view1Coverage: 0,
  view1PassedDoses: 0,
  view1TotalDoses: 0,
  view1Breakdown: [],
  view2Breakdown: [],
  facilityBreakdownV1: [],
  facilityBreakdownV2: [],
};

describe('Dashboard Thai status labels', () => {
  it('avoids misleading PASS/FAIL when no target has been configured', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view1Coverage: 80,
      view1PassedDoses: 8,
      view1TotalDoses: 10,
      view2Coverage: 50,
      view2Passed: 5,
      view2ApplicableTotal: 10,
      view2PendingCount: 0,
    });
    expect(html).toContain('ยังไม่กำหนดเป้า');
    expect(html).toContain('ยังไม่ผ่านเกณฑ์');
    expect(html).not.toContain('>PASS<');
    expect(html).not.toContain('>FAIL<');
    expect(html).not.toContain('ตกหล่น');
  });
});

describe('Issue #89 — Dashboard View 2 denominator display', () => {
  it('shows the applicable denominator next to the percentage and counts ประเมินไม่ได้ children separately', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view2Coverage: 50,
      view2Passed: 4,
      view2ApplicableTotal: 8,
      view2PendingCount: 1,
      view2NotEvaluableCount: 3,
    });

    // ตัวหารอยู่ข้างร้อยละเสมอ (ข้อ 5): ผ่าน X/Y คน — ไม่ใช่แค่ X คน
    expect(html).toContain('ผ่านเกณฑ์ <strong class="text-zinc-800">4/8</strong> คน');
    expect(html).toContain('ยังไม่ผ่านเกณฑ์ <strong class="text-zinc-800">4</strong> คน');
    // เด็กที่ไฟล์ไม่มีคอลัมน์ครบตามกฎ V2 แจ้งแยก — ไม่หายไปในตัวเลข ไม่ถูกนับเป็นไม่ผ่าน
    expect(html).toContain(
      'ข้อมูลไม่ครบ <strong class="text-zinc-800">3</strong> คน (ประเมินไม่ได้ จึงไม่นำมาคำนวณร้อยละ)',
    );
  });

  it('hides the ข้อมูลไม่ครบ line when the summary carries no unevaluable children (or predates #89)', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view2Coverage: 50,
      view2Passed: 5,
      view2ApplicableTotal: 10,
      view2PendingCount: 0,
      view2NotEvaluableCount: 0,
    });
    expect(html).not.toContain('ข้อมูลไม่ครบ');
  });
});

describe('Issue #23 — Dashboard "ยังไม่ผ่านเกณฑ์" value correctness', () => {
  it('I1: current-contract summary shows the applicable-based missed count (7 - 5 = 2), not total - passed (5)', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view2Coverage: 71.43,
      view2Passed: 5,
      view2ApplicableTotal: 7,
      view2PendingCount: 3,
    });

    const missed = missedValuesFrom(html);
    expect(missed.length).toBeGreaterThan(0);
    // First section = เด็กอายุ 1 ปี (the seeded table). Contract: applicable − passed.
    expect(missed[0]).toBe('2');
  });

  it('I2: legacy summary without denominator fields shows an unavailable value, never total - view2Passed', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view2Coverage: 50,
      view2Passed: 5,
      // legacy row: no view2ApplicableTotal / view2PendingCount
    });

    const missed = missedValuesFrom(html);
    expect(missed.length).toBeGreaterThan(0);
    // Tolerant to the exact unavailable wording (— or Thai), but a derived NUMBER
    // (today: 10 - 5 = "5") is forbidden — pending records must not be counted as missed.
    expect(missed[0]).not.toMatch(/^\d/);
  });
});

describe('Issue #102 — Dashboard shows ตรวจสอบประวัติ apart from coverage', () => {
  it('counts children and doses with only a date warning separately from the percentage', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view1Coverage: 75,
      view1PassedDoses: 3,
      view1TotalDoses: 4,
      view1ReviewDoses: 2,
      view2Coverage: 50,
      view2Passed: 1,
      view2ApplicableTotal: 2,
      view2PendingCount: 0,
      view2NotEvaluableCount: 0,
      view2ReviewCount: 1,
    });
    expect(html).toContain('ตรวจสอบประวัติ 2 รายการ (วันที่ผิดปกติ ไม่นำมาคำนวณร้อยละ)');
    expect(html).toContain(
      'ตรวจสอบประวัติ <strong class="text-zinc-800">1</strong> คน (วันที่ผิดปกติ ไม่นำมาคำนวณร้อยละ)',
    );
  });

  it('hides the ตรวจสอบประวัติ lines when there is none (or the summary predates #102)', () => {
    const html = renderDashboardWith({
      ...baseSummary,
      view2Coverage: 50,
      view2Passed: 5,
      view2ApplicableTotal: 10,
      view2PendingCount: 0,
    });
    expect(html).not.toContain('ตรวจสอบประวัติ');
  });
});
