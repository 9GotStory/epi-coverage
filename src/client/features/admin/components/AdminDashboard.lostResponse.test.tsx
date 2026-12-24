// @vitest-environment jsdom
/**
 * Issue #241 — after a Lost Response (CONTEXT.md §50) nobody knows whether a User was changed, so the
 * list is read again and shows the outcome before the admin can repeat the request (ADR-0018).
 *
 * Seam: `AdminDashboard` on its users tab (see `AdminDashboard.rolesHarness.tsx`). Own file: a Radix
 * menu opens only once per file in jsdom.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { toast } from 'sonner';
import { openMenuOf, renderAdminDashboardAs, rowOf } from './AdminDashboard.rolesHarness';
import { changeUser, fetchUsers } from '../../../shared/lib/api';

vi.mock('../../../shared/lib/api');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows the outcome of an approval whose answer never arrived', async () => {
  const toastError = vi.spyOn(toast, 'error');
  renderAdminDashboardAs('admin');
  const menu = await openMenuOf('staff');
  const before = await vi.mocked(fetchUsers).mock.results[0]!.value;
  vi.mocked(changeUser).mockImplementation(async () => {
    vi.mocked(fetchUsers).mockResolvedValue(
      before.map((user: { id: string }) =>
        user.id === 'id-staff' ? { ...user, status: 'approved' } : user,
      ),
    );
    throw new Error('synthetic Lost Response');
  });

  fireEvent.click(within(menu).getByText('อนุมัติสิทธิ์เข้าใช้งาน'));
  fireEvent.click(await screen.findByRole('button', { name: 'อนุมัติ' }));

  await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('synthetic Lost Response'));
  await vi.waitFor(async () =>
    expect(within(await rowOf('staff')).getByText('อนุญาต')).toBeTruthy(),
  );
});
