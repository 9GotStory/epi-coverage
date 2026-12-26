/** @vitest-environment jsdom */
/**
 * Issue #254: a superadmin starts the OpenData sync on the Audit Log tab and sees how it went. The global `fetch`
 * stands for the Worker. All data is synthetic.
 */
import type { OpenDataSyncAnswer } from '@shared/openData';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuditLogsTab } from './AuditLogsTab';

const DAILY: NonNullable<OpenDataSyncAnswer['last']> = {
  sync_id: 'daily',
  finished_at: '2026-12-24T19:01:00.000Z',
  status: 'success',
  success: 10,
  failed: 0,
  fresh: 90,
  source: 'trigger',
};
const MANUAL = { ...DAILY, sync_id: 'manual', source: 'manual' as const };

const worker = {
  sync: null as OpenDataSyncAnswer | null,
  start: () => Response.json({ sync_id: 'manual' }, { status: 202 }) as Response | Error,
  starts: 0,
  auditLogReads: 0,
};

const state = (over: Partial<OpenDataSyncAnswer> = {}): OpenDataSyncAnswer => ({
  running: false,
  last: DAILY,
  unfinished_start: null,
  ...over,
});

const refusal = (status: number, code: string) =>
  Response.json({ error: { code, message: 'synthetic' } }, { status });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  Object.assign(worker, {
    sync: state(),
    start: () => {
      worker.sync = state({ running: true });
      return Response.json({ sync_id: 'manual' }, { status: 202 });
    },
    starts: 0,
    auditLogReads: 0,
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/audit-log') {
      worker.auditLogReads++;
      return Response.json({ events: [] });
    }
    if (url === '/api/backup-status') return Response.json({ state: 'none' });
    if (url !== '/api/opendata/sync') throw new Error(`No fake for ${url}`);
    if (init?.method === 'POST') {
      worker.starts++;
      const answer = worker.start();
      if (answer instanceof Error) throw answer;
      return answer;
    }
    return worker.sync ? Response.json(worker.sync) : refusal(500, 'INTERNAL');
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function open(isSuperadmin = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuditLogsTab isSuperadmin={isSuperadmin} />
    </QueryClientProvider>,
  );
  return client;
}

const button = () =>
  screen.findByRole<HTMLButtonElement>('button', { name: 'ซิงค์ HDC OpenData ตอนนี้' });
const press = async () => {
  await waitFor(async () => expect((await button()).disabled).toBe(false));
  fireEvent.click(await button());
};

it('is not there for anyone but a superadmin', async () => {
  open(false);
  await waitFor(() => expect(worker.auditLogReads).toBe(1));
  expect(screen.queryByRole('button', { name: /OpenData/ })).toBeNull();
});

it('starts the sync, says that it is running, and then how it went', async () => {
  const client = open();
  client.setQueryData(['hdcFullyImmunized', 2570], []);
  expect(await screen.findByText(/อัตโนมัติ.*สำเร็จครบ 10 ชุดข้อมูล/)).toBeTruthy();

  await press();

  expect(await screen.findByText(/กำลังซิงค์/)).toBeTruthy();
  expect((await button()).disabled).toBe(true);
  expect(worker.starts).toBe(1);

  worker.sync = state({ last: { ...MANUAL, status: 'partial_success', success: 8, failed: 2 } });
  await vi.advanceTimersByTimeAsync(3000);

  expect(await screen.findByText(/สั่งเอง.*สำเร็จ 8 จาก 10 ชุดข้อมูล/)).toBeTruthy();
  expect((await button()).disabled).toBe(false);
  // The list below has the new events, and the dashboard will read the new figures
  await waitFor(() => expect(worker.auditLogReads).toBe(2));
  expect(client.getQueryState(['hdcFullyImmunized', 2570])?.isInvalidated).toBe(true);
});

it.each([
  ['upstream_failure', /ดึงข้อมูลไม่ได้.*ยังใช้ข้อมูลเดิม/],
  ['commit_failure', /บันทึกไม่สำเร็จ.*ยังใช้ข้อมูลเดิม/],
] as const)('does not call a %s a success', async (status, text) => {
  worker.sync = state({ last: { ...MANUAL, status, success: 0, failed: 10 } });
  open();
  expect(await screen.findByText(text)).toBeTruthy();
});

it('says so when a sync that was started came to no end', async () => {
  worker.sync = state({ unfinished_start: '2026-12-25T03:00:00.000Z' });
  open();
  expect(await screen.findByText(/ไม่จบ/)).toBeTruthy();
});

it('says so when there has been no sync yet', async () => {
  worker.sync = state({ last: null });
  open();
  expect(await screen.findByText('ยังไม่มีผลการซิงค์')).toBeTruthy();
});

it.each([
  ['too soon', () => refusal(429, 'OPENDATA_SYNC_TOO_SOON'), /ไม่ถึง 5 นาที/],
  ['no right', () => refusal(403, 'FORBIDDEN'), /ไม่มีสิทธิ์/],
  ['a server error', () => refusal(500, 'INTERNAL'), /เซิร์ฟเวอร์ขัดข้อง/],
  ['a Lost Response', () => new TypeError('Failed to fetch'), /ไม่ได้รับคำตอบ/],
])('says why a start came to nothing: %s', async (_, answer, text) => {
  worker.start = answer;
  open();
  await press();
  expect((await screen.findByRole('alert')).textContent).toMatch(text);
});

it('shows the sync that is running when another superadmin was first', async () => {
  worker.start = () => {
    worker.sync = state({ running: true });
    return refusal(409, 'OPENDATA_SYNC_RUNNING');
  };
  open();
  await press();
  expect(await screen.findByText(/กำลังซิงค์/)).toBeTruthy();

  worker.sync = state({ last: MANUAL });
  await vi.advanceTimersByTimeAsync(3000);
  expect(await screen.findByText(/สั่งเอง.*สำเร็จครบ/)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('can still start a sync when the state cannot be read', async () => {
  worker.sync = null;
  open();
  expect(await screen.findByText('อ่านสถานะการซิงค์ไม่ได้')).toBeTruthy();
  expect((await button()).disabled).toBe(false);
});
