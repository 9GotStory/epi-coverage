import type { DashboardSummary } from '../src/shared/dashboardSummaries';
import type { SyntheticAccount } from './localWorker';

/**
 * ข้อมูลจำลองสำหรับ E2E (Issue #93) — สังเคราะห์ทั้งหมด
 * ห้ามใส่ข้อมูลบุคคลจริง ค่าจริง หรือ credential จริงใด ๆ (CLAUDE.md §6)
 */

/** ผู้ใช้จำลอง role user สังกัด รพ.สต. จำลอง */
export const syntheticUser = (overrides: Partial<SyntheticAccount> = {}): SyntheticAccount => ({
  id: 'e2e-user-1',
  google_id: 'e2e-google-sub',
  email: 'e2e-user@example.test',
  name: 'ผู้ทดสอบ จำลอง',
  hoscode: '06422',
  role: 'user',
  status: 'approved',
  ...overrides,
});

/** สรุป dashboard จำลองครบทุกฟิลด์ที่ UI อ่าน (สัญญาปัจจุบัน #23/#89/#102) */
export const summaryFixture = (overrides: Partial<DashboardSummary> = {}): DashboardSummary => ({
  total: 3,
  view1UnknownDoses: 0,
  view1ReviewDoses: 0,
  view1PassedDoses: 10,
  view1TotalDoses: 12,
  view1Coverage: 83.33,
  view1Breakdown: [
    { name: 'BCG', passed: 3, total: 3, coverage: 100 },
    { name: 'HBV เข็ม 1', passed: 2, total: 3, coverage: 66.67 },
  ],
  facilityBreakdownV1: [
    { hoscode: '06422', hosname: 'รพ.สต. จำลอง', total: 12, passed: 10, coverage: 83.33 },
  ],
  view2Passed: 2,
  view2Coverage: 66.67,
  view2Breakdown: [{ name: 'BCG 1 เข็ม', passed: 3, total: 3, coverage: 100 }],
  facilityBreakdownV2: [
    { hoscode: '06422', hosname: 'รพ.สต. จำลอง', total: 3, passed: 2, coverage: 66.67 },
  ],
  view2ApplicableTotal: 3,
  view2PendingCount: 0,
  view2NotEvaluableCount: 0,
  view2ReviewCount: 0,
  ...overrides,
});
