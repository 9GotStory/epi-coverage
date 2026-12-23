// @vitest-environment jsdom
/**
 * Issue #241 — when the answer to a change is lost and the list cannot be read again either, the rows of
 * before are gone: an admin cannot repeat a change whose outcome nobody has seen (ADR-0018).
 *
 * Seam: `AdminDashboard` on its users tab (see `AdminDashboard.rolesHarness.tsx`). Own file: a Radix
 * menu opens only once per file in jsdom.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { openMenuOf, renderAdminDashboardAs } from './AdminDashboard.rolesHarness';
import { changeUser, fetchUsers } from '../../../shared/lib/api';

vi.mock('../../../shared/lib/api');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('offers no row after a change and the reading of the list both got no answer', async () => {
  renderAdminDashboardAs('admin');
  const menu = await openMenuOf('staff');
  vi.mocked(changeUser).mockRejectedValue(new Error('synthetic Lost Response'));
  vi.mocked(fetchUsers).mockRejectedValue(new Error('synthetic outage'));

  fireEvent.click(within(menu).getByText('อนุมัติสิทธิ์เข้าใช้งาน'));
  fireEvent.click(await screen.findByRole('button', { name: 'อนุมัติ' }));

  expect(await screen.findByText('synthetic outage')).toBeTruthy();
  expect(await screen.findByText('ไม่พบข้อมูล')).toBeTruthy();
  expect(screen.queryByText('staff@example.test')).toBeNull();
});
