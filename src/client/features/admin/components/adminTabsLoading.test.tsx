/** @vitest-environment jsdom */
/**
 * The facilities and Audit Log tabs load when they open, and report a failed load. Issue #242: adding and
 * switching a facility, and what is shown after a Lost Response (CONTEXT.md §50).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import {
  fetchAuditLog,
  fetchFacilities,
  saveFacility,
  switchFacility,
} from '../../../shared/lib/api';
import { AuditLogsTab } from './AuditLogsTab';
import { FacilitiesTab } from './FacilitiesTab';

vi.mock('../../../shared/lib/api');

const facility = (hosname: string, is_active = true) => ({ hoscode: '00588', hosname, is_active });

/** Fills in the dialog that adds a Facility and presses save. */
async function addFacility(hoscode: string, hosname: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'เพิ่มสถานบริการ' }));
  fireEvent.change(screen.getByLabelText(/^รหัสสถานบริการ/), { target: { value: hoscode } });
  fireEvent.change(screen.getByLabelText('ชื่อสถานบริการ'), { target: { value: hosname } });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกสถานบริการ' }));
}

beforeEach(() => {
  for (const request of [fetchFacilities, saveFacility, switchFacility]) {
    vi.mocked(request as typeof fetchFacilities).mockReset();
  }
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('lists the facilities, and reloads them after one is switched off', async () => {
  vi.mocked(fetchFacilities).mockResolvedValueOnce([facility('รพ.สต. จำลอง')]);
  vi.mocked(fetchFacilities).mockResolvedValueOnce([facility('รพ.สต. จำลอง', false)]);
  render(<FacilitiesTab />);

  expect(await screen.findByText('เปิดใช้งาน')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(await screen.findByRole('button', { name: /^ยืนยันการ/ }));

  expect(await screen.findByText('ปิดชั่วคราว')).toBeTruthy();
  expect(switchFacility).toHaveBeenCalledWith('00588', false);
});

it('adds a facility under its code as text, without the spaces around it', async () => {
  vi.mocked(fetchFacilities).mockResolvedValueOnce([]);
  vi.mocked(fetchFacilities).mockResolvedValueOnce([facility('สสอ. จำลอง')]);
  render(<FacilitiesTab />);

  await addFacility(' 00588 ', ' สสอ. จำลอง ');

  expect(await screen.findByText('สสอ. จำลอง')).toBeTruthy();
  expect(screen.getByText('00588')).toBeTruthy();
  expect(saveFacility).toHaveBeenCalledWith('00588', 'สสอ. จำลอง');
});

it('does not send a code that lost its leading zero', async () => {
  const warning = vi.spyOn(toast, 'warning');
  vi.mocked(fetchFacilities).mockResolvedValue([]);
  render(<FacilitiesTab />);

  await addFacility('6422', 'รพ.สต. จำลอง');

  expect(warning).toHaveBeenCalledWith('รหัสสถานบริการต้องเป็นตัวเลข 5 หลัก รวมเลข 0 นำหน้า');
  expect(saveFacility).not.toHaveBeenCalled();
});

it('shows the outcome of a change whose answer never arrived', async () => {
  const toastError = vi.spyOn(toast, 'error');
  vi.mocked(fetchFacilities).mockResolvedValueOnce([facility('รพ.สต. จำลอง')]);
  vi.mocked(fetchFacilities).mockResolvedValueOnce([facility('รพ.สต. จำลอง', false)]);
  vi.mocked(switchFacility).mockRejectedValue(new Error('synthetic Lost Response'));
  render(<FacilitiesTab />);

  fireEvent.click(await screen.findByRole('switch'));
  fireEvent.click(await screen.findByRole('button', { name: /^ยืนยันการ/ }));

  expect(await screen.findByText('ปิดชั่วคราว')).toBeTruthy();
  expect(toastError).toHaveBeenCalledWith('synthetic Lost Response');
});

it('offers no row when the list cannot be read again after a change', async () => {
  vi.mocked(fetchFacilities).mockResolvedValueOnce([facility('รพ.สต. จำลอง')]);
  vi.mocked(fetchFacilities).mockRejectedValueOnce(new Error('synthetic outage'));
  vi.mocked(switchFacility).mockRejectedValue(new Error('synthetic Lost Response'));
  render(<FacilitiesTab />);

  fireEvent.click(await screen.findByRole('switch'));
  fireEvent.click(await screen.findByRole('button', { name: /^ยืนยันการ/ }));

  expect(await screen.findByText('synthetic outage')).toBeTruthy();
  expect(screen.queryByText('รพ.สต. จำลอง')).toBeNull();
});

it('shows why the facilities could not be loaded', async () => {
  vi.mocked(fetchFacilities).mockRejectedValue(new Error('synthetic failure'));
  render(<FacilitiesTab />);
  expect(await screen.findByText('synthetic failure')).toBeTruthy();
});

it('lists the Audit Log, or shows why it could not be loaded', async () => {
  const event = {
    log_id: '1',
    email: 'nurse@example.test',
    action: 'synthetic_action',
    details: 'Synthetic details',
    timestamp: '2026-01-01T00:00:00.000Z',
  };
  vi.mocked(fetchAuditLog).mockResolvedValueOnce([event]);
  render(<AuditLogsTab />);
  await waitFor(() => expect(screen.getByText('nurse@example.test')).toBeTruthy());
  cleanup();

  vi.mocked(fetchAuditLog).mockRejectedValueOnce(new Error('synthetic failure'));
  render(<AuditLogsTab />);
  expect(await screen.findByText('synthetic failure')).toBeTruthy();
});
