// @vitest-environment jsdom
/**
 * Issue #239 — the LoginScreen hands the whole page to the Worker, which redirects to Google and back.
 * Issues #171 / #175 — a refused sign-in shows the refusal texts in docs/features.md §1. Who is refused is
 * decided by the Worker alone (src/worker/googleSignIn.test.ts).
 *
 * Seam: the real AuthProvider, ProtectedRoute and LoginScreen in a memory router, under StrictMode as in
 * the app, with a fake Worker Session. Assertions are on what the User sees. All data is synthetic.
 */
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ProtectedRoute } from '../../../shared/components/ProtectedRoute';
import { AuthProvider } from '../../../shared/contexts/AuthContext';
import {
  fakeWorkerSession,
  syntheticUser,
  type SessionState,
} from '../../../shared/testing/fakeWorkerSession';
import { LoginScreen } from './LoginScreen';

function renderAt(address: string, session: SessionState = null) {
  fakeWorkerSession(session);
  const router = createMemoryRouter(
    [
      { path: '/login', element: <LoginScreen /> },
      { path: '/dashboard', element: <div>Dashboard page</div> },
      {
        element: <ProtectedRoute />,
        children: [{ path: '/records', element: <div>Records page</div> }],
      },
    ],
    { initialEntries: [address] },
  );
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

const signInLink = () => screen.findByRole('link', { name: 'Continue with Google' });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LoginScreen', () => {
  it('starts the sign-in at the Worker', async () => {
    renderAt('/login');
    expect((await signInLink()).getAttribute('href')).toBe('/api/auth/google');
  });

  it('asks to come back to the page that required sign-in', async () => {
    renderAt('/records?tab=view2');
    expect((await signInLink()).getAttribute('href')).toBe(
      '/api/auth/google?returnTo=%2Frecords%3Ftab%3Dview2',
    );
  });

  it('still asks to come back to that page after a sign-in that failed', async () => {
    renderAt('/login?signin=failed&returnTo=%2Frecords%3Ftab%3Dview2');
    expect((await signInLink()).getAttribute('href')).toBe(
      '/api/auth/google?returnTo=%2Frecords%3Ftab%3Dview2',
    );
  });

  it('takes a User who is signed in already to the dashboard', async () => {
    renderAt('/login', syntheticUser);
    expect(await screen.findByText('Dashboard page')).toBeTruthy();
  });

  it.each([
    ['rejected', 'บัญชีนี้ถูกระงับสิทธิ์การเข้าใช้งาน กรุณาติดต่อผู้ดูแลระบบ'],
    ['invalid_status', 'ไม่สามารถเข้าสู่ระบบได้ เนื่องจากสถานะบัญชีไม่ถูกต้อง กรุณาติดต่อผู้ดูแลระบบ'],
    ['unregistered', 'บัญชี Google นี้ยังไม่ได้ลงทะเบียนในระบบ กรุณาติดต่อผู้ดูแลระบบ'],
    ['too_many', 'มีการเข้าสู่ระบบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่'],
    ['failed', 'Google Sign-In was unsuccessful.'],
  ])('says why a sign-in gave no Session: %s', async (problem, text) => {
    renderAt(`/login?signin=${problem}`);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(await signInLink()).toBeTruthy();
  });

  it('shows nothing for a reason it does not know, so an address cannot put words on the page', async () => {
    renderAt('/login?signin=Call+this+number');
    await signInLink();
    expect(screen.queryByText(/Call this number/)).toBeNull();
  });
});
