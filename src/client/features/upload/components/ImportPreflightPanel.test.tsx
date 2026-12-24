// @vitest-environment jsdom
/**
 * Issue #111 — the preflight summary must make the scope unmistakable and gate a risky import
 * behind typing the exact number. Issue #136 — births outside the Cohort Birth Range are a risk
 * condition of their own, with its own typed number. Seam: the rendered panel. Synthetic counts only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ImportPreflightPanel } from './ImportPreflightPanel';
import type { ImportPreflight } from '@shared/imports';

const risky: ImportPreflight = {
  fingerprint: 'synthetic',
  age_group: '1yr',
  fiscal_year: 2569,
  mode: 'sync',
  progress: 0,
  matched: 0,
  new_records: 143,
  would_deactivate: 181,
  active_before: 181,
  outside_cohort: 0,
  facilities: [
    {
      hoscode: '00001',
      active_before: 181,
      matched: 0,
      new_records: 143,
      would_deactivate: 181,
      outside_cohort: 0,
    },
  ],
  risk: {
    zero_match_hoscodes: ['00001'],
    shrink_over_threshold: true,
    outside_cohort_birth_range: false,
  },
  cohort_birth_range: { start: '2024-10-01', end: '2025-09-30' },
  outside_cohort_fiscal_year: null,
  required_confirmations: { existing_children: 181 },
  shrink_threshold: 0.2,
};
const safe: ImportPreflight = {
  ...risky,
  matched: 181,
  new_records: 0,
  would_deactivate: 0,
  facilities: [
    {
      hoscode: '00001',
      active_before: 181,
      matched: 181,
      new_records: 0,
      would_deactivate: 0,
      outside_cohort: 0,
    },
  ],
  risk: {
    zero_match_hoscodes: [],
    shrink_over_threshold: false,
    outside_cohort_birth_range: false,
  },
  required_confirmations: null,
};
/** The #136 incident: FY2569 2-year births synced into an empty FY2570. */
const wrongYear: ImportPreflight = {
  ...safe,
  age_group: '2yr',
  fiscal_year: 2570,
  matched: 0,
  new_records: 203,
  active_before: 0,
  outside_cohort: 203,
  cohort_birth_range: { start: '2024-10-01', end: '2025-09-30' },
  outside_cohort_fiscal_year: 2569,
  facilities: [
    {
      hoscode: '00001',
      active_before: 0,
      matched: 0,
      new_records: 200,
      would_deactivate: 0,
      outside_cohort: 200,
    },
    {
      hoscode: '00002',
      active_before: 0,
      matched: 0,
      new_records: 3,
      would_deactivate: 0,
      outside_cohort: 3,
    },
  ],
  risk: { zero_match_hoscodes: [], shrink_over_threshold: false, outside_cohort_birth_range: true },
  required_confirmations: { outside_cohort: 203 },
};
/** A sync that shrinks the existing children and also carries 2 out-of-range births. */
const twoRisks: ImportPreflight = {
  ...risky,
  outside_cohort: 2,
  outside_cohort_fiscal_year: 2568,
  facilities: [
    {
      hoscode: '00001',
      active_before: 181,
      matched: 0,
      new_records: 143,
      would_deactivate: 181,
      outside_cohort: 2,
    },
  ],
  risk: {
    zero_match_hoscodes: ['00001'],
    shrink_over_threshold: true,
    outside_cohort_birth_range: true,
  },
  required_confirmations: { existing_children: 181, outside_cohort: 2 },
};

afterEach(() => {
  cleanup();
});

describe('Issue #111 — ImportPreflightPanel', () => {
  it('states the target table and fiscal year prominently with the per-facility counts', () => {
    render(
      <ImportPreflightPanel
        preflight={safe}
        isBusy={false}
        errorMsg=""
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: /เด็ก 1 ปี.*ปีงบประมาณ 2569/ })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '00001' })).toBeTruthy();
  });

  it('a risky import keeps the confirm button disabled until the exact number is typed', () => {
    const onConfirm = vi.fn();
    render(
      <ImportPreflightPanel
        preflight={risky}
        isBusy={false}
        errorMsg=""
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText(/พิมพ์ตัวเลข 181/);
    const confirm = screen.getByRole('button', { name: /ยืนยันนำเข้า/ }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '180' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '181' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith({ existing_children: '181' });
  });

  it('a safe import needs only the confirm click and offers no typed-number field', () => {
    const onConfirm = vi.fn();
    render(
      <ImportPreflightPanel
        preflight={safe}
        isBusy={false}
        errorMsg=""
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText(/พิมพ์ตัวเลข/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันนำเข้า/ }));
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });

  it('states the shrink threshold the server applied instead of a hardcoded one', () => {
    render(
      <ImportPreflightPanel
        preflight={{ ...risky, shrink_threshold: 0.25 }}
        isBusy={false}
        errorMsg=""
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/เกิน 25%/)).toBeTruthy();
  });

  it('cancel calls back without confirming', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ImportPreflightPanel
        preflight={risky}
        isBusy={false}
        errorMsg=""
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('Issue #136 — births outside the Cohort Birth Range (กลุ่มเกิดของปีงบประมาณ)', () => {
  it('names the count, the range and the year the births match, and asks for the out-of-range count', () => {
    const onConfirm = vi.fn();
    render(
      <ImportPreflightPanel
        preflight={wrongYear}
        isBusy={false}
        errorMsg=""
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    const warning = screen.getByText(/ไม่อยู่ในกลุ่มเกิดของ/);
    expect(warning.textContent).toMatch(/203 รายชื่อ/);
    expect(warning.textContent).toMatch(/เด็ก 2 ปี ปีงบประมาณ 2570/);
    expect(warning.textContent).toMatch(/1 ต\.ค\. 2567.*30 ก\.ย\. 2568/);
    expect(screen.getByText(/วันเกิดตรงกับปีงบประมาณ 2569/)).toBeTruthy();
    const confirm = screen.getByRole('button', { name: /ยืนยันนำเข้า/ }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/พิมพ์ตัวเลข 203/), { target: { value: '203' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith({ outside_cohort: '203' });
  });

  it('names no year when the out-of-range births match more than one', () => {
    render(
      <ImportPreflightPanel
        preflight={{ ...wrongYear, outside_cohort_fiscal_year: null }}
        isBusy={false}
        errorMsg=""
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/ไม่อยู่ในกลุ่มเกิดของ/)).toBeTruthy();
    expect(screen.queryByText(/วันเกิดตรงกับปีงบประมาณ/)).toBeNull();
  });

  it('shows the out-of-range count of each facility only when some row is out of range', () => {
    render(
      <ImportPreflightPanel
        preflight={wrongYear}
        isBusy={false}
        errorMsg=""
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'ไม่อยู่ในกลุ่มเกิด' })).toBeTruthy();
    const row = screen.getByRole('cell', { name: '00002' }).closest('tr') as HTMLTableRowElement;
    expect(row.lastElementChild?.textContent).toBe('3');
    cleanup();
    render(
      <ImportPreflightPanel
        preflight={safe}
        isBusy={false}
        errorMsg=""
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole('columnheader', { name: 'ไม่อยู่ในกลุ่มเกิด' })).toBeNull();
  });

  it('two risk conditions need both numbers before the import can be confirmed', () => {
    const onConfirm = vi.fn();
    render(
      <ImportPreflightPanel
        preflight={twoRisks}
        isBusy={false}
        errorMsg=""
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    const confirm = screen.getByRole('button', { name: /ยืนยันนำเข้า/ }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/พิมพ์ตัวเลข 181/), { target: { value: '181' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/พิมพ์ตัวเลข 2 /), { target: { value: '2' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith({ existing_children: '181', outside_cohort: '2' });
  });
});
