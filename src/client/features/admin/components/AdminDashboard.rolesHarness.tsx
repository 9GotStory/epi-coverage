/**
 * Shared harness for the Issue #166 / #169 (ADR-0013) row-action tests and the Issue #174 status-badge tests: `AdminDashboard` on its users
 * tab, with the signed-in User from `AuthContext` and the API client mocked by the test file.
 *
 * Each Role has its own test file: in jsdom, once a test has opened a Radix dropdown menu, a menu in
 * a later test of the same file no longer opens, and vitest isolates modules per file.
 *
 * All fixtures are synthetic. No real health data, CID, identifiers, or secrets.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';
import { AdminDashboard } from './AdminDashboard';
import { AuthContext } from '../../../shared/contexts/AuthContext';
import { fetchBackupStatus, fetchFacilities, fetchUsers } from '../../../shared/lib/api';
import type { UserRole } from '../../../shared/types';
import type { UserAccount } from '@shared/users';

// Radix menus in jsdom: pointer-capture stubs and a PointerEvent constructor; menus open by keyboard.
HTMLElement.prototype.hasPointerCapture ??= () => false;
HTMLElement.prototype.setPointerCapture ??= () => undefined;
HTMLElement.prototype.releasePointerCapture ??= () => undefined;
HTMLElement.prototype.scrollIntoView ??= () => undefined;
window.PointerEvent = window.MouseEvent as unknown as typeof PointerEvent;

// `status` is any stored value: the database can hold a value that is not an Approval Status (Issue #174).
const person = (key: string, role: UserRole, status: string = 'approved'): UserAccount => ({
  id: `id-${key}`,
  email: `${key}@example.test`,
  name: `ผู้ใช้จำลอง ${key}`,
  hoscode: '06422',
  role,
  status,
});

/** A `user` row whose stored status is exactly `status`, whether or not it is an Approval Status (Issue #174). */
export const userWithStoredStatus = (key: string, status: string) => person(key, 'user', status);

/** Signs in as `self` with the given Role, next to a pending `user`, an `admin`, a `superadmin` and any `extraRows`. */
export const renderAdminDashboardAs = (signedInRole: UserRole, extraRows: UserAccount[] = []) => {
  const self = person('self', signedInRole);
  const users = [
    self,
    person('staff', 'user', 'pending'),
    person('other-admin', 'admin'),
    person('other-superadmin', 'superadmin'),
    ...extraRows,
  ];
  vi.mocked(fetchUsers).mockResolvedValue(users);
  vi.mocked(fetchFacilities).mockResolvedValue([
    { hoscode: '00588', hosname: 'สสอ. จำลอง', is_active: true },
    { hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: true },
    { hoscode: '06499', hosname: 'รพ.สต. ปิดแล้ว', is_active: false },
  ]);
  vi.mocked(fetchBackupStatus).mockResolvedValue({ state: 'none' });
  const auth = { user: self } as unknown as React.ContextType<typeof AuthContext>;
  const router = createMemoryRouter([{ path: '/', element: <AdminDashboard /> }]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
};

/** The table row of the User of `key`. */
export const rowOf = async (key: string) =>
  (await screen.findByText(`${key}@example.test`)).closest('tr')!;

/** Whether the actions menu of the row of `key` is disabled. */
export const isMenuDisabled = async (key: string) => {
  const row = await rowOf(key);
  return (within(row).getByRole('button', { name: 'Open menu' }) as HTMLButtonElement).disabled;
};

/** Opens the actions menu of the row of `key` and returns it. */
export const openMenuOf = async (key: string) => {
  const row = await rowOf(key);
  fireEvent.keyDown(within(row).getByRole('button', { name: 'Open menu' }), { key: 'Enter' });
  return screen.getByRole('menu');
};
