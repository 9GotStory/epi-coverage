/** @vitest-environment jsdom */
/** The facilities and Audit Log tabs load when they open, and report a failed load. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthContext } from '../../../shared/contexts/AuthContext';
import { fetchApi, fetchAuditLog } from '../../../shared/lib/api';
import { AuditLogsTab } from './AuditLogsTab';
import { FacilitiesTab } from './FacilitiesTab';

vi.mock('../../../shared/lib/api');

const facility = (hosname: string) => ({ hoscode: '00588', hosname, is_active: true });

const renderFacilities = () =>
  render(
    <AuthContext.Provider
      value={{
        user: null,
        isLoading: false,
        sessionEnded: false,
        sessionUnknown: false,
        retrySession: () => {},
        logout: async () => {},
      }}
    >
      <FacilitiesTab />
    </AuthContext.Provider>,
  );

beforeEach(() => {
  vi.mocked(fetchApi).mockReset();
});
afterEach(cleanup);

it('lists the facilities, and reloads them after one is switched off', async () => {
  let name = 'รพ.สต. ก่อน';
  vi.mocked(fetchApi).mockImplementation(async (action) => {
    if (action === 'getFacilities') return { data: [facility(name)] };
    name = 'รพ.สต. หลัง';
    return { data: { success: true } };
  });
  renderFacilities();

  expect(await screen.findByText('รพ.สต. ก่อน')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(await screen.findByRole('button', { name: /^ยืนยันการ/ }));

  expect(await screen.findByText('รพ.สต. หลัง')).toBeTruthy();
  expect(fetchApi).toHaveBeenCalledWith(
    'upsertFacility',
    expect.objectContaining({ hoscode: '00588', isActive: false }),
  );
});

it('shows why the facilities could not be loaded', async () => {
  vi.mocked(fetchApi).mockRejectedValue(new Error('synthetic failure'));
  renderFacilities();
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
