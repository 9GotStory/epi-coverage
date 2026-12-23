import { memo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../shared/contexts/AuthContext';
import { useDashboardSummaries } from '../shared/hooks/useDashboardSummaries';
import { useDashboardSummaryYears } from '../shared/hooks/useDashboardSummaryYears';
import { getComparisonFiscalYears } from './comparison/model';
import { useTargetSettings } from '../shared/hooks/useTargetSettings';
import { SubNav } from '../widgets/layout/SubNav';
import {
  ChevronRightIcon,
  ActivityIcon,
  TargetIcon,
  ChevronDownIcon,
  ChevronUpIcon,
} from 'lucide-react';

import { AgeGroupExpandedView } from '../shared/components/AgeGroupExpandedView';
import { isRenderableGroupSummary } from '../shared/utils/dashboardLogic';
import type { LegacyCompatibleGroupSummary } from '../shared/utils/dashboardLogic';
import { formatDateTimeStr, getCurrentFiscalYear } from '../shared/utils/dateUtils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../shared/components/ui/select';

// ──────────────────────────────────────────────
// AgeGroupSection Component
// ──────────────────────────────────────────────
const AgeGroupSection = memo(function AgeGroupSection({
  age,
  ageGroup,
  summary,
  updatedAt,
  targetView1,
  targetView2,
  fiscalYear,
  quarter,
  isLoading,
  path,
  signedIn,
}: {
  age: string;
  ageGroup: string;
  summary: LegacyCompatibleGroupSummary | null;
  updatedAt?: string | null;
  targetView1?: number;
  targetView2?: number;
  fiscalYear: number;
  quarter: number | 'all';
  isLoading: boolean;
  path: string;
  signedIn: boolean;
}) {
  const navigate = useNavigate();
  const [isExpanded, setIsExpanded] = useState(false);
  if (isLoading) {
    return (
      <div className="bg-white rounded-2xl p-6 border border-zinc-200 animate-pulse mb-6">
        <div className="h-6 bg-zinc-200 rounded w-1/4 mb-4" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-28 bg-zinc-100 rounded-xl" />
          <div className="h-28 bg-zinc-100 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <section className="bg-white rounded-2xl p-6 border border-zinc-200 mb-6">
        <h2 className="text-xl font-bold text-zinc-900">ภาพรวมเด็กอายุครบ {age}</h2>
        <p className="mt-3 text-sm text-zinc-500">
          ยังไม่มีข้อมูลสรุปปีงบประมาณ {fiscalYear}
          {quarter === 'all' ? '' : ` ไตรมาส ${quarter}`}
        </p>
      </section>
    );
  }

  const v1TargetMet = targetView1 !== undefined ? summary.view1Coverage >= targetView1 : true;
  const v2TargetMet = targetView2 !== undefined ? summary.view2Coverage >= targetView2 : true;

  return (
    <section className="bg-white rounded-2xl p-6 border border-zinc-200 shadow-sm mb-6">
      <div className="flex justify-between items-center mb-5">
        <div>
          <h2 className="text-xl font-bold text-zinc-900">ภาพรวมเด็กอายุครบ {age}</h2>
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 mt-1">
            <p className="text-sm text-zinc-500">
              เด็กกลุ่มเป้าหมาย:{' '}
              <strong className="text-zinc-800">{summary.total.toLocaleString()}</strong> คน
            </p>
            {updatedAt && (
              <p className="text-xs text-zinc-400 bg-zinc-100 px-2 py-0.5 rounded-full w-fit">
                อัปเดตล่าสุด: {formatDateTimeStr(updatedAt)}
              </p>
            )}
          </div>
        </div>
        <button
          onClick={() => navigate(path)}
          className="text-sm font-medium text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 px-4 py-2 rounded-full transition-colors flex items-center gap-1"
        >
          ดูข้อมูลรายบุคคล <ChevronRightIcon className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* View 1 Card */}
        <div className="bg-zinc-50/80 rounded-xl p-5 border border-zinc-200 relative overflow-hidden group hover:border-blue-300 transition-colors">
          <div className="absolute top-0 left-0 w-1 h-full bg-blue-400" />
          <div className="flex justify-between items-start mb-2">
            <div>
              <div className="flex items-center gap-2">
                <ActivityIcon className="w-4 h-4 text-blue-500" />
                <h3 className="font-semibold text-zinc-800">มุมมองที่ 1 (รายวัคซีน)</h3>
              </div>
              <p className="text-xs text-zinc-500 mt-1">ความครอบคลุมของวัคซีนแต่ละเข็ม</p>
            </div>
            <span
              className={`inline-flex items-center px-2 py-1 rounded text-[10px] font-bold tracking-wide uppercase ${summary.view1TotalDoses === 0 || targetView1 === undefined ? 'bg-zinc-100 text-zinc-600' : v1TargetMet ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}
            >
              {summary.view1TotalDoses === 0
                ? 'ยังประเมินไม่ได้'
                : targetView1 === undefined
                  ? 'ยังไม่กำหนดเป้า'
                  : v1TargetMet
                    ? 'ถึงเป้าหมาย'
                    : 'ต่ำกว่าเป้าหมาย'}
            </span>
          </div>

          <div className="mt-4 flex items-end justify-between">
            <div>
              <p className="text-3xl font-bold text-zinc-900 tracking-tight">
                {summary.view1TotalDoses === 0 ? '—' : summary.view1Coverage.toFixed(2)}
                <span className="text-xl text-zinc-400 font-medium ml-0.5">%</span>
              </p>
              <p className="text-sm text-zinc-500 mt-1">
                ผ่านเกณฑ์{' '}
                <strong className="text-zinc-800">
                  {summary.view1PassedDoses.toLocaleString()}
                </strong>{' '}
                จาก{' '}
                <strong className="text-zinc-800">
                  {summary.view1TotalDoses.toLocaleString()}
                </strong>{' '}
                รายการประเมินรายเข็ม
                {!!summary.view1UnknownDoses && (
                  <span className="block">
                    ข้อมูลไม่เพียงพอ {summary.view1UnknownDoses.toLocaleString()} รายการ
                    (ไม่นำมาคำนวณร้อยละ)
                  </span>
                )}
                {!!summary.view1ReviewDoses && (
                  <span className="block">
                    ตรวจสอบประวัติ {summary.view1ReviewDoses.toLocaleString()} รายการ (วันที่ผิดปกติ
                    ไม่นำมาคำนวณร้อยละ)
                  </span>
                )}
              </p>
            </div>
            <div className="text-right">
              {targetView1 !== undefined && (
                <p className="text-[10px] text-zinc-400 mt-1">เป้าหมาย: {targetView1}% ขึ้นไป</p>
              )}
            </div>
          </div>

          <div className="w-full bg-zinc-200 h-1.5 rounded-full mt-4 overflow-hidden relative">
            <div
              className={`absolute h-full rounded-full transition-all duration-500 ${v1TargetMet ? 'bg-green-500' : 'bg-blue-500'}`}
              style={{ width: `${summary.view1Coverage}%` }}
            />
            <div
              className="absolute h-full w-0.5 bg-zinc-400 top-0"
              style={{ left: `${targetView1}%` }}
            />
          </div>
        </div>

        {/* View 2 Card */}
        <div className="bg-zinc-50/80 rounded-xl p-5 border border-zinc-200 relative overflow-hidden group hover:border-emerald-300 transition-colors">
          <div className="absolute top-0 left-0 w-1 h-full bg-emerald-400" />
          <div className="flex justify-between items-start mb-2">
            <div>
              <div className="flex items-center gap-2">
                <TargetIcon className="w-4 h-4 text-emerald-500" />
                <h3 className="font-semibold text-zinc-800">มุมมองที่ 2 (ครบชุด)</h3>
              </div>
              <p className="text-xs text-zinc-500 mt-1">เด็กที่ผ่านเกณฑ์วัคซีนครบชุด</p>
            </div>
            <span
              className={`inline-flex items-center px-2 py-1 rounded text-[10px] font-bold tracking-wide uppercase ${summary.view2ApplicableTotal === 0 || targetView2 === undefined ? 'bg-zinc-100 text-zinc-600' : v2TargetMet ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}
            >
              {summary.view2ApplicableTotal === 0
                ? 'ยังประเมินไม่ได้'
                : targetView2 === undefined
                  ? 'ยังไม่กำหนดเป้า'
                  : v2TargetMet
                    ? 'ถึงเป้าหมาย'
                    : 'ต่ำกว่าเป้าหมาย'}
            </span>
          </div>

          <div className="mt-4 flex items-end justify-between">
            <div>
              {/* Issue #79: a zero applicable denominator means the cohort is not evaluable yet —
                  show the em dash like View 1, never a measured-looking 0.00% (docs/features.md §3.5/§3.7).
                  Legacy snapshots without view2ApplicableTotal keep showing their stored number. */}
              <p className="text-3xl font-bold text-zinc-900 tracking-tight">
                {summary.view2ApplicableTotal === 0 ? '—' : summary.view2Coverage.toFixed(2)}
                <span className="text-xl text-zinc-400 font-medium ml-0.5">%</span>
              </p>
              <p className="text-sm text-zinc-500 mt-1">
                {/* Issue #89: แสดงตัวหารข้างร้อยละเสมอ — "ผ่าน X/Y คน" + จำนวนที่ประเมินไม่ได้แยกไว้
                    สรุปรุ่นเก่าที่ไม่มี view2ApplicableTotal ยังแสดงเลขที่เก็บไว้เดิม */}
                ผ่านเกณฑ์{' '}
                <strong className="text-zinc-800">
                  {summary.view2Passed.toLocaleString()}
                  {typeof summary.view2ApplicableTotal === 'number'
                    ? `/${summary.view2ApplicableTotal.toLocaleString()}`
                    : ''}
                </strong>{' '}
                คน
                <span className="mx-1.5 text-zinc-300">·</span>
                ยังไม่ผ่านเกณฑ์{' '}
                <strong className="text-zinc-800">
                  {typeof summary.view2ApplicableTotal === 'number'
                    ? (summary.view2ApplicableTotal - summary.view2Passed).toLocaleString()
                    : '—'}
                </strong>{' '}
                คน
                {!!summary.view2NotEvaluableCount && (
                  <span className="block">
                    ข้อมูลไม่ครบ{' '}
                    <strong className="text-zinc-800">
                      {summary.view2NotEvaluableCount.toLocaleString()}
                    </strong>{' '}
                    คน (ประเมินไม่ได้ จึงไม่นำมาคำนวณร้อยละ)
                  </span>
                )}
                {/* Issue #102: คำเตือนวันที่เป็นงานตรวจข้อมูลต้นทาง ไม่ใช่ยังไม่ผ่านเกณฑ์ — สรุปรุ่นก่อน #102 ไม่มีฟิลด์นี้ */}
                {!!summary.view2ReviewCount && (
                  <span className="block">
                    ตรวจสอบประวัติ{' '}
                    <strong className="text-zinc-800">
                      {summary.view2ReviewCount.toLocaleString()}
                    </strong>{' '}
                    คน (วันที่ผิดปกติ ไม่นำมาคำนวณร้อยละ)
                  </span>
                )}
              </p>
            </div>
            <div className="text-right">
              {targetView2 !== undefined && (
                <p className="text-[10px] text-zinc-400 mt-1">เป้าหมาย: {targetView2}% ขึ้นไป</p>
              )}
            </div>
          </div>

          <div className="w-full bg-zinc-200 h-1.5 rounded-full mt-4 overflow-hidden relative">
            <div
              className={`absolute h-full rounded-full transition-all duration-500 ${v2TargetMet ? 'bg-green-500' : 'bg-emerald-500'}`}
              style={{ width: `${summary.view2Coverage}%` }}
            />
            <div
              className="absolute h-full w-0.5 bg-zinc-400 top-0"
              style={{ left: `${targetView2}%` }}
            />
          </div>
        </div>
      </div>

      {/* ── Expanded Area Toggle ── */}
      <div className="mt-4 flex justify-center">
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-800 flex items-center gap-1 transition-colors px-4 py-2 rounded-full hover:bg-zinc-100"
        >
          {isExpanded ? (
            <>
              ซ่อนรายละเอียด <ChevronUpIcon className="w-4 h-4" />
            </>
          ) : (
            <>
              ดูรายละเอียดการประเมิน <ChevronDownIcon className="w-4 h-4" />
            </>
          )}
        </button>
      </div>

      {isExpanded && (
        <AgeGroupExpandedView
          summary={summary}
          targetView1={targetView1}
          targetView2={targetView2}
          fiscalYear={fiscalYear}
          quarter={quarter}
          ageGroup={ageGroup}
          updatedAt={updatedAt}
          signedIn={signedIn}
        />
      )}
    </section>
  );
});

// ──────────────────────────────────────────────
// Main Dashboard Page
// ──────────────────────────────────────────────
export function Dashboard() {
  const currentYear = getCurrentFiscalYear();
  const [fiscalYear, setFiscalYear] = useState<number>(currentYear);
  const { tables, isLoading: yearsLoading, error: yearsError } = useDashboardSummaryYears();
  // Always offer the current FY, including when its first summary has not yet
  // been saved. Add past/future years only when annual snapshots exist.
  // Preserve a manually chosen FY if background discovery later changes.
  const availableYears = [
    ...new Set([currentYear, fiscalYear, ...getComparisonFiscalYears(tables)]),
  ].sort((a, b) => b - a);

  const { getTarget } = useTargetSettings();
  const [quarter, setQuarter] = useState<number | 'all'>('all');
  // Issue #200 (ADR-0014): only a signed-in user sees the Facility Breakdown. Read here, beside the
  // summary query, so a Sign-out re-renders it and the summaries are fetched again without a token
  const { user } = useAuth();
  const signedIn = user !== null;

  // The clock-based current FY is selectable immediately, independently of
  // the historical-year discovery query. No missing summary is fabricated as 0.
  const {
    data: summaries,
    isLoading: summariesLoading,
    error: summariesError,
  } = useDashboardSummaries(fiscalYear, quarter);

  const targetQuarter = quarter === 'all' ? 4 : quarter;
  const targetView1 = getTarget(targetQuarter, 1, undefined, fiscalYear);
  const targetView2 = getTarget(targetQuarter, 2, undefined, fiscalYear);

  const getSummary = (table: string) => {
    // Backend owns canonical annual precedence (_all over legacy, Issue #22).
    // Issue #80: a parseable-but-fieldless summaryData row is NOT renderable —
    // treat it as no summary instead of crashing on `view2Coverage.toFixed`.
    const found = summaries.find(
      (s) => s.targetTable === table && isRenderableGroupSummary(s.summaryData),
    );
    return found
      ? { data: found.summaryData as LegacyCompatibleGroupSummary, updatedAt: found.updated_at }
      : { data: null, updatedAt: null };
  };

  const summary1yr = getSummary('Epi_1_Year');
  const summary2yr = getSummary('Epi_2_Year');
  const summary3yr = getSummary('Epi_3_Year');
  const summary5yr = getSummary('Epi_5_Year');

  return (
    <div className="flex flex-col min-h-screen bg-zinc-50/50">
      <SubNav title="ภาพรวมความครอบคลุมวัคซีน" />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <p className="text-zinc-500 font-medium">
            สรุปผลการประเมินวัคซีน
            {fiscalYear !== undefined ? ` ปีงบประมาณ ${fiscalYear}` : ''}
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="dashboard-fiscal-year"
              className="text-[14px] text-zinc-500 font-medium whitespace-nowrap"
            >
              ปีงบประมาณ:
            </label>
            <Select
              value={fiscalYear?.toString()}
              disabled={yearsLoading || !!yearsError}
              onValueChange={(value) => {
                setFiscalYear(Number(value));
                setQuarter('all');
              }}
            >
              <SelectTrigger
                id="dashboard-fiscal-year"
                aria-label="ปีงบประมาณ"
                className="w-[135px] bg-white h-[34px] text-[14px]"
              >
                <SelectValue placeholder="เลือกปี" />
              </SelectTrigger>
              <SelectContent>
                {availableYears.map((year) => (
                  <SelectItem key={year} value={String(year)}>
                    {year}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <label
              htmlFor="dashboard-quarter"
              className="text-[14px] text-zinc-500 font-medium whitespace-nowrap"
            >
              ไตรมาส:
            </label>
            <Select
              value={quarter.toString()}
              onValueChange={(val) => setQuarter(val === 'all' ? 'all' : Number(val))}
            >
              <SelectTrigger
                id="dashboard-quarter"
                aria-label="ไตรมาส"
                className="w-[200px] bg-white h-[34px] text-[14px]"
              >
                <SelectValue placeholder="เลือกไตรมาส" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">ภาพรวมทั้งปีงบประมาณ</SelectItem>
                <SelectItem value="1">ไตรมาส 1 (ต.ค. - ธ.ค.)</SelectItem>
                <SelectItem value="2">ไตรมาส 2 (ม.ค. - มี.ค.)</SelectItem>
                <SelectItem value="3">ไตรมาส 3 (เม.ย. - มิ.ย.)</SelectItem>
                <SelectItem value="4">ไตรมาส 4 (ก.ค. - ก.ย.)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {yearsLoading && (
          <p role="status" className="text-sm text-zinc-500">
            กำลังโหลดปีงบประมาณย้อนหลัง...
          </p>
        )}
        {yearsError && (
          <p role="alert" className="text-sm text-red-700">
            โหลดปีงบประมาณย้อนหลังไม่สำเร็จ: {yearsError}
          </p>
        )}
        {summariesError ? (
          <p role="alert" className="text-sm text-red-700">
            โหลดข้อมูลสรุปปีงบประมาณ {fiscalYear} ไม่สำเร็จ: {summariesError}
          </p>
        ) : (
          <>
            <AgeGroupSection
              age="1 ปี"
              ageGroup="1yr"
              summary={summary1yr.data}
              updatedAt={summary1yr.updatedAt}
              targetView1={targetView1}
              targetView2={targetView2}
              fiscalYear={fiscalYear}
              quarter={quarter}
              isLoading={summariesLoading}
              path="/dashboard/epi-1yr"
              signedIn={signedIn}
            />

            <AgeGroupSection
              age="2 ปี"
              ageGroup="2yr"
              summary={summary2yr.data}
              updatedAt={summary2yr.updatedAt}
              targetView1={targetView1}
              targetView2={targetView2}
              fiscalYear={fiscalYear}
              quarter={quarter}
              isLoading={summariesLoading}
              path="/dashboard/epi-2yr"
              signedIn={signedIn}
            />

            <AgeGroupSection
              age="3 ปี"
              ageGroup="3yr"
              summary={summary3yr.data}
              updatedAt={summary3yr.updatedAt}
              targetView1={targetView1}
              targetView2={targetView2}
              fiscalYear={fiscalYear}
              quarter={quarter}
              isLoading={summariesLoading}
              path="/dashboard/epi-3yr"
              signedIn={signedIn}
            />

            <AgeGroupSection
              age="5 ปี"
              ageGroup="5yr"
              summary={summary5yr.data}
              updatedAt={summary5yr.updatedAt}
              targetView1={targetView1}
              targetView2={targetView2}
              fiscalYear={fiscalYear}
              quarter={quarter}
              isLoading={summariesLoading}
              path="/dashboard/epi-5yr"
              signedIn={signedIn}
            />
          </>
        )}
      </main>
    </div>
  );
}
