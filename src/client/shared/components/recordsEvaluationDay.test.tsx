// @vitest-environment jsdom
/**
 * Issue #238 — both individual lists evaluate children on the Thai calendar day, whatever the time
 * zone of the machine showing them.
 *
 * Seam: the result filter of each list and its record count. The table rows are virtualized and
 * render nothing in jsdom.
 *
 * All fixtures are synthetic. No real health data, CID, identifiers, or secrets.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { markSourceAware } from '@shared/vaccine/ruleEngine';
import type { VaccineRule } from '@shared/vaccine/ruleEngine';
import type { EpiRecord } from '../types';
import { HdcRecordsView } from './HdcRecordsView';
import { View1AgeRecords } from './View1AgeRecords';

vi.mock('../exportUtils', () => ({ exportToExcel: vi.fn(), exportToPdf: vi.fn() }));

const rule = (view_type: 1 | 2): VaccineRule => ({
  rule_id: `v${view_type}-mmr`,
  fiscal_year: 2569,
  age_group: '1yr',
  view_type,
  vaccine_group: 'MMR',
  display_name: 'MMR',
  hdc_code: '',
  required_fields: ['mmr1_date'],
  logic_type: 'ALL',
  is_required_for_v2: true,
  is_active: true,
  target_age_months: 9,
});
/** Reaches the Target Age of 9 months on 10 December 2025. */
const child: EpiRecord = {
  hoscode: '00000',
  hosname: 'สถานบริการจำลอง',
  pid: 'P-1',
  cid: '0000000000000',
  name: 'เด็ก',
  lname: 'ทดสอบ',
  birth: '2025-03-10',
  mmr1_date: '',
  source_columns: JSON.stringify(['birth', 'mmr1_date']),
};

const originalTimeZone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = 'UTC';
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
});

describe.each([
  { list: 'View 1', List: View1AgeRecords, filter: 'ผลการประเมิน', missing: 'ไม่ครบ' },
  { list: 'View 2', List: HdcRecordsView, filter: 'ผลตามกฎ', missing: 'ไม่ผ่าน' },
])('$list list', ({ List, filter, missing }) => {
  const countWith = (now: string, result: string) => {
    vi.setSystemTime(new Date(now));
    const client = new QueryClient();
    client.setQueryData(['vaccineRules', 2569, '1yr'], markSourceAware([rule(1), rule(2)]));
    render(
      <QueryClientProvider client={client}>
        <List
          age={1}
          fiscalYear={2569}
          quarter="all"
          data={[child]}
          isLoading={false}
          error={null}
          asOfDate={null}
        />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText(filter), { target: { value: result } });
    return screen.getByText(/^แสดง \d+ จาก \d+ คน$/).textContent;
  };

  it('keeps the child not yet due at 23:30 in Thailand the day before', () => {
    expect(countWith('2025-12-09T16:30:00Z', 'ยังไม่ถึงเกณฑ์')).toBe('แสดง 1 จาก 1 คน');
  });

  it('counts the dose as missing at 01:30 in Thailand, while UTC is still on the day before', () => {
    expect(countWith('2025-12-09T18:30:00Z', missing)).toBe('แสดง 1 จาก 1 คน');
  });
});

describe('Issue #267 — the age shown in the View 2 list', () => {
  // The virtualizer measures its scroll container; jsdom reports 0, which renders no rows.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
  });
  afterEach(() => vi.restoreAllMocks());

  it('is reckoned on the same day as the result, also when the list stays open past midnight', () => {
    const client = new QueryClient();
    client.setQueryData(['vaccineRules', 2569, '1yr'], markSourceAware([rule(2)]));
    const data = [child];
    const list = () => (
      <QueryClientProvider client={client}>
        <HdcRecordsView
          age={1}
          fiscalYear={2569}
          quarter="all"
          data={data}
          isLoading={false}
          error={null}
          asOfDate={null}
        />
      </QueryClientProvider>
    );
    const row = () => screen.getByText('0000000000000').closest('tr')?.textContent;

    vi.setSystemTime(new Date('2025-12-09T23:30:00+07:00'));
    const { rerender } = render(list());
    expect(row()).toContain('(อายุ 8 เดือน)');
    expect(row()).toContain('ยังไม่ถึงเกณฑ์');

    vi.setSystemTime(new Date('2025-12-10T00:30:00+07:00'));
    rerender(list());
    expect(row()).toContain('(อายุ 9 เดือน)');
    expect(row()).toContain('ไม่ผ่าน');
  });
});
