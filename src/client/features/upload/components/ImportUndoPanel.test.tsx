// @vitest-environment jsdom
/**
 * Issue #139 (#112) — the Import Undo preview must make the scope unmistakable, show the effect per facility,
 * and explain every refusal with its recovery. Seam: the rendered panel. Synthetic counts only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ImportUndoPreview, ImportUndoRefusal } from '@shared/imports';
import { undoPreview, undoRefusedAs } from '../../../shared/test/importAnswers';
import { ImportUndoPanel } from './ImportUndoPanel';

const renderPanel = (
  preview: ImportUndoPreview,
  handlers = { onConfirm: vi.fn(), onCancel: vi.fn() },
) => render(<ImportUndoPanel preview={preview} isBusy={false} errorMsg="" {...handlers} />);

afterEach(() => {
  cleanup();
});

describe('Issue #139 — ImportUndoPanel', () => {
  it('states the table and Fiscal Year prominently, with who imported, when and in which mode', () => {
    renderPanel(undoPreview);
    expect(screen.getByRole('heading', { name: /เด็ก 1 ปี.*ปีงบประมาณ 2569/ })).toBeTruthy();
    expect(screen.getByText(/admin@example\.test/)).toBeTruthy();
    expect(screen.getByText(/ซิงค์ไฟล์เต็ม/)).toBeTruthy();
    expect(screen.getByText(/11\/11\/2569|2569-11-11|11 พ\.ย\./)).toBeTruthy();
  });

  it('shows how many rows each facility would deactivate and reactivate', () => {
    renderPanel(undoPreview);
    const row = screen.getByRole('cell', { name: '00002' }).closest('tr')!;
    expect(row.textContent).toContain('3');
    expect(screen.getByRole('cell', { name: '00001' }).closest('tr')!.textContent).toMatch(
      /140.*181/,
    );
  });

  it('warns when no Active Records would remain, and only then', () => {
    renderPanel(undoPreview);
    expect(screen.queryByText(/ไม่มีรายการที่เปิดใช้งานเหลือ/)).toBeNull();
    cleanup();
    renderPanel({ ...undoPreview, active_after: 0 });
    expect(screen.getByText(/ไม่มีรายการที่เปิดใช้งานเหลือ/)).toBeTruthy();
  });

  it('confirms with one click and cancels without confirming', () => {
    const onConfirm = vi.fn(),
      onCancel = vi.fn();
    renderPanel(undoPreview, { onConfirm, onCancel });
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /ยืนยันย้อนการนำเข้า/ }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it.each<[ImportUndoRefusal, RegExp, boolean]>([
    ['NO_BATCH', /ยังไม่มีการนำเข้า/, false],
    ['ALREADY_UNDONE', /ถูกย้อนไปแล้ว/, true],
    ['NEWER_IMPORT', /การนำเข้าที่ใหม่กว่า/, true],
    ['UPDATED_EXISTING', /อัปเดตข้อมูลเด็กที่มีอยู่แล้ว/, true],
    ['RECORDS_DIFFER', /ไม่ตรงกับที่การนำเข้าล่าสุดบันทึกไว้/, true],
  ])(
    'explains the refusal %s in Thai, names the recovery where one exists, and has no button',
    (refusal, text, hasRecovery) => {
      renderPanel(undoRefusedAs(refusal));
      expect(screen.getByRole('heading', { name: /เด็ก 1 ปี.*ปีงบประมาณ 2569/ })).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryAllByText(/นำเข้าไฟล์ที่ถูกต้องอีกครั้ง/).length > 0).toBe(hasRecovery);
      expect(screen.queryByRole('button')).toBeNull();
    },
  );
});
