/** @vitest-environment jsdom */
/**
 * Issue #302: a superadmin sees on `/admin` whether the weekly backup works. The global `fetch` stands for the
 * Worker. All data is synthetic.
 */
import type { BackupStatus } from '@shared/backupStatus';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../../shared/contexts/AuthContext';
import type { UserRole } from '../../../shared/types';
import { AdminDashboard } from './AdminDashboard';

window.PointerEvent = window.MouseEvent as unknown as typeof PointerEvent;

const LAST = '2026-12-26T20:00:05.000Z';
const FAILED = '2027-01-02T20:00:05.000Z';

let status: BackupStatus | null;
let asked: string[];

beforeEach(() => {
  status = { state: 'ok', last_backup: LAST };
  asked = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    switch (url) {
      case '/api/users':
        return Response.json({ users: [] });
      case '/api/facilities':
        return Response.json({ facilities: [] });
      case '/api/audit-log':
        return Response.json({ events: [] });
      case '/api/opendata/sync':
        return Response.json({ running: false, last: null, unfinished_start: null });
      case '/api/backup-status':
        return status
          ? Response.json(status)
          : Response.json({ error: { code: 'INTERNAL', message: 'synthetic' } }, { status: 500 });
      default:
        throw new Error(`No fake for ${url}`);
    }
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openAs(role: UserRole) {
  const auth = { user: { id: 'U-1', role } } as unknown as React.ContextType<typeof AuthContext>;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <RouterProvider router={createMemoryRouter([{ path: '/', element: <AdminDashboard /> }])} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const openAuditLog = () =>
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'ประวัติการใช้งาน' }), { button: 0 });
const card = () => screen.findByRole('region', { name: 'การสำรองข้อมูล' });
/** Once the answer is there; until then there is no warning either. */
const answered = () => waitFor(() => expect(asked).toContain('/api/backup-status'));

it('shows the last backup on the Audit Log tab, and no warning, while all is well', async () => {
  openAs('superadmin');
  openAuditLog();
  await waitFor(async () =>
    expect((await card()).textContent).toMatch(/สำรองสำเร็จล่าสุด \d+ \S+ 2569 \d\d:\d\d น\./),
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each<[string, BackupStatus, RegExp]>([
  ['is too old', { state: 'overdue', last_backup: LAST }, /เกิน 8 วัน.*สำรองสำเร็จล่าสุด \d+ \S+ 2569/],
  ['was never made', { state: 'overdue', last_backup: null }, /ยังไม่เคยสำรองข้อมูลสำเร็จ/],
  [
    'could not be read from the database',
    { state: 'failed', step: 'read_database', failed_at: FAILED, last_backup: null },
    /ล้มเหลว.*2570.*อ่านฐานข้อมูลไม่สำเร็จ ยังไม่มีไฟล์สำรองที่ใช้ได้/,
  ],
  [
    'could not be written',
    { state: 'failed', step: 'write_file', failed_at: FAILED, last_backup: LAST },
    /ล้มเหลว.*2570.*บันทึกไฟล์ไม่สำเร็จ ไฟล์สำรองที่ใช้ได้ล่าสุดคือ \d+ \S+ 2569/,
  ],
  [
    'is there, but the old ones are too',
    { state: 'failed', step: 'delete_old_backups', failed_at: FAILED, last_backup: FAILED },
    /ลบไฟล์เก่าไม่สำเร็จ.*2570.*ใช้ได้ตามปกติ/,
  ],
])('warns on the first tab when a backup %s', async (_, answer, text) => {
  status = answer;
  openAs('superadmin');
  expect((await screen.findByRole('alert')).textContent).toMatch(text);
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('จัดการผู้ใช้งาน');
});

it('says that the first backup is still to come, without a warning', async () => {
  status = { state: 'waiting' };
  openAs('superadmin');
  openAuditLog();
  await waitFor(async () => expect((await card()).textContent).toMatch(/กำลังรอรอบแรก/));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows nothing where no backups are made', async () => {
  status = { state: 'none' };
  openAs('superadmin');
  openAuditLog();
  await answered();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'การสำรองข้อมูล' })).toBeNull());
  expect(screen.getByRole('region', { name: /OpenData/ })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says so when the status cannot be read', async () => {
  status = null;
  openAs('superadmin');
  openAuditLog();
  await waitFor(async () => expect((await card()).textContent).toMatch(/อ่านสถานะ.*ไม่ได้/));
});

it('shows an admin nothing about backups, and does not ask', async () => {
  status = { state: 'overdue', last_backup: null };
  openAs('admin');
  openAuditLog();
  await waitFor(() => expect(asked).toContain('/api/audit-log'));
  expect(screen.queryByText(/สำรอง/)).toBeNull();
  expect(asked).not.toContain('/api/backup-status');
});
