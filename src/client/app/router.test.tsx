// @vitest-environment jsdom
/**
 * Issue #235 — every route, redirect and signed-in-only guard, pinned across the react-router upgrade.
 *
 * Seam: the app's own `router` with the real pages, layouts and AuthProvider, nested as in main.tsx. Only
 * the global `fetch` and Google sign-in are faked. Assertions are on the address and the page the User
 * ends up at. All data is synthetic.
 */
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../shared/contexts/AuthContext';
import type { User } from '../shared/types';
import { router } from './router';

vi.hoisted(() => vi.stubEnv('VITE_GAS_API_URL', 'https://example.test/exec'));
vi.mock('@react-oauth/google', () => ({ useGoogleLogin: () => () => {} }));

/** Text that only the page at that address shows. */
const PAGE = {
  '/login': 'Welcome Back',
  '/pending': 'รอการอนุมัติ',
  '/dashboard': 'ภาพรวมความครอบคลุมวัคซีน',
  '/dashboard/epi-1yr': 'EPI Tracking Dashboard (เด็ก 1 ปี)',
  '/dashboard/epi-2yr': 'EPI Tracking Dashboard (เด็ก 2 ปี)',
  '/dashboard/epi-3yr': 'EPI Tracking Dashboard (เด็ก 3 ปี)',
  '/dashboard/epi-5yr': 'EPI Tracking Dashboard (เด็ก 5 ปี)',
  '/dashboard/comparison': 'เปรียบเทียบผลการดำเนินงานรายปีงบประมาณ',
  '/admin': 'ระบบตั้งค่าและควบคุม (Admin Control Panel)',
  '/upload': 'นำเข้าข้อมูลวัคซีน (EPI)',
} as const;
type Path = keyof typeof PAGE;

type Account = Pick<User, 'role' | 'status' | 'hoscode'>;
const USER: Account = { role: 'user', status: 'approved', hoscode: '00001' };
const ADMIN: Account = { role: 'admin', status: 'approved', hoscode: '00001' };
const SUPERADMIN: Account = { role: 'superadmin', status: 'approved', hoscode: '00001' };
const DISTRICT_OFFICE_ADMIN: Account = { role: 'admin', status: 'approved', hoscode: '00588' };
const PENDING: Account = { role: 'user', status: 'pending', hoscode: '00001' };
const REJECTED: Account = { role: 'user', status: 'rejected', hoscode: '00001' };

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, String(value));
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

async function visit(path: string, account: Account | null) {
  if (account) {
    localStorage.setItem('user', JSON.stringify({ id: 'U-1', name: 'Synthetic User', ...account }));
    localStorage.setItem('token', 'synthetic-session-token');
  }
  await router.navigate(path);
  expect(window.location.pathname).toBe(path);
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

async function expectPage(path: Path) {
  expect((await screen.findAllByText(PAGE[path])).length).toBeGreaterThan(0);
  expect(window.location.pathname).toBe(path);
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ status: 400, data: { error: 'synthetic: no data' } }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('without signing in', () => {
  it.each<[string, Path]>([
    ['/', '/dashboard'],
    ['/dashboard', '/dashboard'],
    ['/login', '/login'],
    ['/pending', '/pending'],
    ['/setup', '/login'],
    ['/dashboard/epi-1yr', '/login'],
    ['/dashboard/epi-2yr', '/login'],
    ['/dashboard/epi-3yr', '/login'],
    ['/dashboard/epi-5yr', '/login'],
    ['/dashboard/comparison', '/login'],
    ['/admin', '/login'],
    ['/upload', '/login'],
  ])('%s leads to %s', async (from, to) => {
    await visit(from, null);
    await expectPage(to);
  });

  it('an unknown address shows Not Found and stays where it is', async () => {
    await visit('/no-such-page', null);

    expect(await screen.findByText(/404/)).toBeTruthy();
    expect(window.location.pathname).toBe('/no-such-page');
  });
});

describe('signed in', () => {
  it.each<[string, Account, string, Path]>([
    ['a user', USER, '/', '/dashboard'],
    ['a user', USER, '/dashboard', '/dashboard'],
    ['a user', USER, '/dashboard/epi-1yr', '/dashboard/epi-1yr'],
    ['a user', USER, '/dashboard/epi-2yr', '/dashboard/epi-2yr'],
    ['a user', USER, '/dashboard/epi-3yr', '/dashboard/epi-3yr'],
    ['a user', USER, '/dashboard/epi-5yr', '/dashboard/epi-5yr'],
    ['a user', USER, '/dashboard/comparison', '/dashboard/comparison'],
    ['a user', USER, '/admin', '/dashboard'],
    ['a user', USER, '/upload', '/dashboard'],
    ['a user', USER, '/login', '/dashboard'],
    ['a user', USER, '/pending', '/dashboard'],
    ['a user', USER, '/setup', '/dashboard'],
    ['an admin', ADMIN, '/dashboard/epi-1yr', '/dashboard/epi-1yr'],
    ['an admin', ADMIN, '/admin', '/admin'],
    ['an admin of another facility', ADMIN, '/upload', '/dashboard'],
    ['a superadmin', SUPERADMIN, '/dashboard/epi-1yr', '/dashboard/epi-1yr'],
    ['a superadmin', SUPERADMIN, '/admin', '/admin'],
    ['a District Office admin', DISTRICT_OFFICE_ADMIN, '/upload', '/upload'],
    ['a pending account', PENDING, '/dashboard', '/dashboard'],
    ['a pending account', PENDING, '/dashboard/epi-1yr', '/pending'],
    ['a pending account', PENDING, '/admin', '/pending'],
    ['a pending account', PENDING, '/login', '/pending'],
    ['a pending account', PENDING, '/setup', '/pending'],
    ['a rejected account', REJECTED, '/dashboard/epi-1yr', '/login'],
  ])('%s (%o) opening %s arrives at %s', async (_who, account, from, to) => {
    await visit(from, account);
    await expectPage(to);
  });
});

describe('moving between pages', () => {
  it('a navigation link opens its page and Back returns to the previous one', async () => {
    await visit('/dashboard', USER);
    await expectPage('/dashboard');

    fireEvent.click(screen.getByRole('link', { name: 'Year Comparison' }));
    await expectPage('/dashboard/comparison');

    await act(async () => window.history.back());
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    await expectPage('/dashboard');
  });

  it.each<[string, Account | null, Path, string, Path]>([
    ['the home address', null, '/login', '/', '/dashboard'],
    ['a page that requires sign-in', null, '/dashboard', '/admin', '/login'],
    ['a page closed to the Role', USER, '/dashboard/comparison', '/admin', '/dashboard'],
    ['a page closed to the facility', USER, '/dashboard/comparison', '/upload', '/dashboard'],
  ])('Back after %s redirects skips that address', async (_what, account, start, via, to) => {
    await visit(start, account);
    await expectPage(start);

    await act(async () => {
      await router.navigate(via);
    });
    await expectPage(to);

    await act(async () => window.history.back());
    await waitFor(() => expect(window.location.pathname).toBe(start));
    await expectPage(start);
  });
});
