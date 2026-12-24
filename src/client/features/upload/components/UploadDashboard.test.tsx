// @vitest-environment jsdom
/**
 * Issue #134 (#115) — the upload page must make the Summary Regeneration scope visible before
 * anything is written, and must say when an import wrote no Dashboard Summary.
 * Issue #136 — the page preselects no Fiscal Year; nothing can start until the admin chooses one.
 *
 * Seam: the rendered page with the real `useUploadManager`; only external boundaries are mocked
 * (the API module, the file parser, `sonner`). All records are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ServerAnswerError } from '../../../shared/lib/api';
import {
  parsedFile,
  riskyPreflight,
  safePreflight,
  syncPreflight,
  syntheticRow,
  writtenBatch,
} from '../../../shared/test/importAnswers';
import { UploadDashboard } from './UploadDashboard';

const api = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  preflightImport: vi.fn(),
  confirmImport: vi.fn(),
}));
const parser = vi.hoisted(() => ({ parseHdcFile: vi.fn() }));
vi.mock('../../../shared/lib/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
  fetchVaccineRules: async () => [],
}));
vi.mock('@shared/import/parseHdcFile', () => parser);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UploadDashboard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.fetchApi.mockReset();
  api.preflightImport.mockReset().mockResolvedValue(safePreflight);
  api.confirmImport.mockReset().mockResolvedValue(writtenBatch);
  parser.parseHdcFile.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Issue #134 — Summary Regeneration confirmation', () => {
  it('the dialog title names the selected Fiscal Year and the description lists the four Age Groups', async () => {
    // Pin today (options 2567–2571); only Date is faked so the dialog's timers still run.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-12T09:00:00+07:00'));
    renderPage();
    // A year other than the current one, so the title is shown to follow the selector.
    fireEvent.change(screen.getByRole('combobox', { name: 'ปีงบประมาณ' }), {
      target: { value: '2569' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'ประมวลผล Dashboard ใหม่ทั้งหมด' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByRole('heading', { name: 'ประมวลผล Dashboard ใหม่ · ปีงบประมาณ 2569' }),
    ).toBeTruthy();
    const description = within(dialog).getByText(/กลุ่มอายุ/);
    for (const label of ['เด็ก 1 ปี', 'เด็ก 2 ปี', 'เด็ก 3 ปี', 'เด็ก 5 ปี'])
      expect(description.textContent).toContain(label);
    expect(api.fetchApi).not.toHaveBeenCalledWith('saveDashboardSummary', expect.anything());
  });

  it('the advanced-tool heading says Summary Regeneration, not Sync Summaries', () => {
    renderPage();
    expect(
      screen.getByRole('heading', { name: /ประมวลผล Dashboard ใหม่ \(Summary Regeneration\)/ }),
    ).toBeTruthy();
    expect(screen.queryByText(/Sync Summaries/)).toBeNull();
  });
});

describe('Issue #134 — import result when no summary was created', () => {
  it('a successful import whose table has no Active Records left says no summary was created', async () => {
    parser.parseHdcFile.mockResolvedValue(parsedFile);
    api.fetchApi.mockImplementation(async (action: string) => ({
      data: action === 'getEpiData' ? [] : { success: true },
    }));
    const { container } = renderPage();
    fireEvent.change(screen.getByRole('combobox', { name: 'ปีงบประมาณ' }), {
      target: { value: '2569' },
    });

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['x'], 'EPI-1YEAR.json', { type: 'application/json' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: /ตรวจสอบก่อนนำเข้า/ }));
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันนำเข้า/ }));

    await screen.findByText('นำเข้าข้อมูลสำเร็จ');
    expect(screen.getByText('ไม่ได้สร้างสรุปเพราะไม่มีรายการที่เปิดใช้งาน')).toBeTruthy();
    await waitFor(() =>
      expect(api.fetchApi).not.toHaveBeenCalledWith('saveDashboardSummary', expect.anything()),
    );
  });
});

describe('Issue #217 — import result when the summary step fails after the Import', () => {
  it('says the records are imported and the summary needs regenerating, never that the Import failed', async () => {
    parser.parseHdcFile.mockResolvedValue(parsedFile);
    api.fetchApi.mockImplementation(async (action: string) => {
      if (action === 'getEpiData') return { data: [syntheticRow] };
      return { data: { success: false, error: 'write failed' } };
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container } = renderPage();
    fireEvent.change(screen.getByRole('combobox', { name: 'ปีงบประมาณ' }), {
      target: { value: '2569' },
    });
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'EPI-1YEAR.json', { type: 'application/json' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: /ตรวจสอบก่อนนำเข้า/ }));
    fireEvent.click(await screen.findByRole('button', { name: /ยืนยันนำเข้า/ }));

    await screen.findByText('นำเข้าข้อมูลสำเร็จ');
    const notice = screen.getByText(/นำเข้าข้อมูลแล้ว แต่/);
    expect(notice.textContent).toContain('สร้างสรุป Dashboard ไม่สำเร็จ');
    expect(notice.textContent).toContain('ประมวลผล Dashboard ใหม่');
    expect(screen.queryByText('เกิดข้อผิดพลาด')).toBeNull();
    expect(screen.queryByText('write failed')).toBeNull();
    // The way to retry the step: Summary Regeneration for the same Fiscal Year stays available.
    expect(
      (screen.getByRole('button', { name: 'ประมวลผล Dashboard ใหม่ทั้งหมด' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    vi.restoreAllMocks();
  });
});

describe('Issue #136 — no default Fiscal Year on the upload page', () => {
  const chooseFile = (container: HTMLElement) =>
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'EPI-1YEAR.json', { type: 'application/json' })] },
    });

  it('starts with no Fiscal Year selected', () => {
    renderPage();
    const select = screen.getByRole('combobox', { name: 'ปีงบประมาณ' }) as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(select.selectedOptions[0].textContent).toBe('เลือกปีงบประมาณ');
  });

  it('accepts no file and offers no Summary Regeneration until a year is chosen', async () => {
    parser.parseHdcFile.mockResolvedValue({ rows: [], columns: [] });
    const { container } = renderPage();
    const regenerate = screen.getByRole('button', {
      name: 'ประมวลผล Dashboard ใหม่ทั้งหมด',
    }) as HTMLButtonElement;
    expect(regenerate.disabled).toBe(true);
    chooseFile(container);
    expect(parser.parseHdcFile).not.toHaveBeenCalled();
    expect(screen.getByText('เลือกปีงบประมาณก่อนอัปโหลดไฟล์')).toBeTruthy();

    fireEvent.change(screen.getByRole('combobox', { name: 'ปีงบประมาณ' }), {
      target: { value: '2569' },
    });
    expect(regenerate.disabled).toBe(false);
    chooseFile(container);
    await waitFor(() => expect(parser.parseHdcFile).toHaveBeenCalledTimes(1));
  });
});

describe('Issue #247 — one confirmation imports the whole file', () => {
  const modeSelect = () =>
    screen.getByRole('combobox', { name: 'วิธีปรับปรุงข้อมูล' }) as HTMLSelectElement;
  async function openConfirmation(mode?: 'sync') {
    parser.parseHdcFile.mockResolvedValue(parsedFile);
    api.fetchApi.mockResolvedValue({ data: [] });
    const { container } = renderPage();
    fireEvent.change(screen.getByRole('combobox', { name: 'ปีงบประมาณ' }), {
      target: { value: '2569' },
    });
    if (mode) fireEvent.change(modeSelect(), { target: { value: mode } });
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [new File(['x'], 'EPI-1YEAR.json', { type: 'application/json' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: /ตรวจสอบก่อนนำเข้า/ }));
    return (await screen.findByRole('button', { name: /ยืนยันนำเข้า/ })) as HTMLButtonElement;
  }

  it('sends the numbers that were typed and shows the counts of the server', async () => {
    api.preflightImport.mockResolvedValue(riskyPreflight);
    const confirm = await openConfirmation();
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/พิมพ์ตัวเลข 3 /), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/พิมพ์ตัวเลข 2 /), { target: { value: '2' } });
    fireEvent.click(confirm);

    const result = await screen.findByText('นำเข้าข้อมูลสำเร็จ');
    expect(result.parentElement!.textContent).toMatch(/สำเร็จจำนวน 5 รายการ/);
    expect(api.confirmImport.mock.calls[0][3].typed).toEqual({
      existing_children: '3',
      outside_cohort: '2',
    });
  });

  it('says that the Import is running without a percentage it does not know', async () => {
    api.confirmImport.mockReturnValue(new Promise(() => {}));
    fireEvent.click(await openConfirmation());
    expect(await screen.findByText(/กำลังนำเข้าข้อมูล/)).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('after a refusal the file can be examined again without choosing it again', async () => {
    api.confirmImport.mockRejectedValue(new ServerAnswerError('x', 'STALE_PREFLIGHT'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(await openConfirmation());
    expect(await screen.findByText(/ข้อมูลเดิมเปลี่ยนไป/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /ตรวจสอบก่อนนำเข้า/ }));
    await screen.findByRole('button', { name: /ยืนยันนำเข้า/ });
    expect(api.preflightImport).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it('deactivates nobody unless Full-File Sync is chosen, and says what that needs (Issue #248)', () => {
    renderPage();
    expect(modeSelect().value).toBe('merge');
    expect(screen.queryByText(/ครบทุกคนของหน่วยบริการ/)).toBeNull();
    fireEvent.change(modeSelect(), { target: { value: 'sync' } });
    expect(modeSelect().value).toBe('sync');
    expect(screen.getByText(/ครบทุกคนของหน่วยบริการ/)).toBeTruthy();
  });

  it('a Full-File Sync names the children it deactivates before and after it (Issue #248)', async () => {
    api.preflightImport.mockResolvedValue(syncPreflight);
    api.confirmImport.mockResolvedValue({ ...writtenBatch, mode: 'sync', deactivated: 3 });
    const confirm = await openConfirmation('sync');

    expect(api.preflightImport.mock.calls[0][2]).toBe('sync');
    expect(screen.getByText(/จะปิดสถานะเด็กเดิม 3 จาก 5 คน/)).toBeTruthy();
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/พิมพ์ตัวเลข 3 /), { target: { value: '3' } });
    fireEvent.click(confirm);

    await screen.findByText('นำเข้าข้อมูลสำเร็จ');
    expect(api.confirmImport.mock.calls[0][3].preflight).toEqual(syncPreflight);
    expect(screen.getByText('ปิดสถานะจากการซิงค์').parentElement!.textContent).toMatch(/3$/);
  });
});

describe('Issue #139 — Import Undo section', () => {
  it('has its own table and year with no defaults, previews once both are chosen and confirms with one click', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-12T09:00:00+07:00'));
    api.fetchApi.mockImplementation(async (action: string) => {
      if (action === 'previewEpiImportUndo')
        return {
          data: {
            success: true,
            eligible: true,
            batchId: 'b1',
            targetTable: 'Epi_2_Year',
            fiscalYear: '2569',
            mode: 'merge',
            importedAt: '2026-11-11T03:00:00.000Z',
            importedBy: 'admin@example.test',
            wouldDeactivate: 4,
            wouldReactivate: 0,
            activeAfter: 0,
            summariesWillBeRemoved: true,
            byHoscode: [{ hoscode: '00001', wouldDeactivate: 4, wouldReactivate: 0 }],
          },
        };
      if (action === 'undoEpiImport')
        return { data: { success: true, deactivated: 4, reactivated: 0, summariesRemoved: true } };
      return { data: { success: true } };
    });
    renderPage();
    const table = screen.getByRole('combobox', {
      name: 'กลุ่มอายุที่จะย้อนการนำเข้า',
    }) as HTMLSelectElement;
    const year = screen.getByRole('combobox', {
      name: 'ปีงบประมาณที่จะย้อนการนำเข้า',
    }) as HTMLSelectElement;
    expect([table.value, year.value]).toEqual(['', '']);
    fireEvent.change(table, { target: { value: 'Epi_2_Year' } });
    fireEvent.change(year, { target: { value: '2569' } });
    expect(await screen.findByRole('heading', { name: /เด็ก 2 ปี.*ปีงบประมาณ 2569/ })).toBeTruthy();
    expect(api.fetchApi).toHaveBeenCalledWith('previewEpiImportUndo', {
      targetTable: 'Epi_2_Year',
      fiscalYear: '2569',
    });
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันย้อนการนำเข้า/ }));
    expect(await screen.findByText(/ย้อนการนำเข้าล่าสุดของเด็ก 2 ปี ปีงบประมาณ 2569 แล้ว/)).toBeTruthy();
    expect(api.fetchApi).toHaveBeenCalledWith('undoEpiImport', {
      batchId: 'b1',
      expected: { wouldDeactivate: 4, wouldReactivate: 0 },
    });
    await waitFor(() =>
      expect(api.fetchApi).not.toHaveBeenCalledWith('saveDashboardSummary', expect.anything()),
    );
  });
});
