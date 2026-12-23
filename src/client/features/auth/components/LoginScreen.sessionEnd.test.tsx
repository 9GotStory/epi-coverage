// @vitest-environment jsdom
/**
 * Issue #159 (spec for #155) — the LoginScreen explains a Session End (CONTEXT.md §51).
 * Issue #239 — the Session is a cookie, so the Worker's answers alone say whether it goes on.
 *
 * Seam: the rendered app shell — the real AuthProvider, App root, ProtectedRoute and LoginScreen in a
 * memory router with a public page and a page that requires sign-in, under StrictMode as in the app. The
 * Worker's Session is faked behind the global `fetch`. Assertions are on what the User sees. All data is
 * synthetic.
 */
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../../../shared/contexts/AuthContext';
import { ProtectedRoute } from '../../../shared/components/ProtectedRoute';
import { SessionEndRedirect } from '../../../shared/components/SessionEndRedirect';
import { fetchApi, fetchSession } from '../../../shared/lib/api';
import {
  fakeWorkerSession,
  syntheticUser,
  type SessionState,
} from '../../../shared/testing/fakeWorkerSession';
import { GlobalNav } from '../../../widgets/layout/GlobalNav';
import App from '../../../App';
import { LoginScreen } from './LoginScreen';

vi.hoisted(() => vi.stubEnv('VITE_GAS_API_URL', 'https://example.test/exec'));

const SESSION_END_NOTICE = 'เซสชันสิ้นสุดแล้ว กรุณาเข้าสู่ระบบอีกครั้ง';

/** Any request of a page to the Worker; which one it is does not matter to a Session End. */
function RequestButton({ label, send }: { label: string; send: () => Promise<unknown> }) {
  return <button onClick={() => send().catch(() => {})}>{label}</button>;
}

function renderApp(initialPath: string, session: SessionState = syntheticUser) {
  const worker = fakeWorkerSession(session, () => ({
    status: 401,
    data: { error: 'Unauthorized: No token provided' },
  }));
  // Mirrors the app router: SessionEndRedirect wraps every route, LoginScreen is outside the App root
  const router = createMemoryRouter(
    [
      {
        element: <SessionEndRedirect />,
        children: [
          { path: '/login', element: <LoginScreen /> },
          {
            path: '/',
            element: <App />,
            children: [
              {
                path: 'dashboard',
                element: (
                  <div>
                    Public dashboard
                    <GlobalNav />
                    <RequestButton label="Load public" send={fetchSession} />
                  </div>
                ),
              },
              {
                element: <ProtectedRoute />,
                children: [
                  {
                    path: 'records',
                    element: (
                      <div>
                        Records page
                        <GlobalNav />
                        <RequestButton label="Load records" send={fetchSession} />
                        <RequestButton label="Load from GAS" send={() => fetchApi('getEpiData')} />
                      </div>
                    ),
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  // main.tsx places AuthProvider inside QueryClientProvider (Issue #200: it clears the cache on sign-in, Sign-out and Session End)
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return { router, worker };
}

/** Each distinct arrival at the LoginScreen, so a test can check that a Session End redirects once. */
function countLoginArrivals(router: ReturnType<typeof renderApp>['router']) {
  const arrivals = new Set<string>();
  router.subscribe((state) => {
    if (state.location.pathname === '/login') arrivals.add(state.location.key);
  });
  return arrivals;
}

async function click(label: string) {
  const button = await screen.findByText(label);
  await act(async () => {
    fireEvent.click(button);
  });
}

async function signOutFromTheMenu() {
  fireEvent.click(await screen.findByTitle('Sign Out'));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'ออกจากระบบ' }));
  });
}

/** Holds back every answer of the Worker from now on, so a test can choose the order they arrive in. */
function holdAnswers() {
  const held: { method: string; answer: (response: Response) => Promise<void> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          held.push({
            method: init?.method ?? 'GET',
            answer: (response) => act(async () => resolve(response)),
          });
        }),
    ),
  );
  return held;
}

async function comeBackToTheTab() {
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Issue #159 — a Session End is explained on the LoginScreen', () => {
  it('a 401 on a page that requires sign-in leads to the LoginScreen with the notice, and back afterwards', async () => {
    const { router, worker } = renderApp('/records');
    await screen.findByText('Records page');
    worker.session = 'ended';

    await click('Load records');

    const link = await screen.findByRole('link', { name: 'Continue with Google' });
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByText(SESSION_END_NOTICE)).toBeTruthy();
    expect(link.getAttribute('href')).toBe('/api/auth/google?returnTo=%2Frecords');
  });

  it('a 401 on the public dashboard also leads to the LoginScreen with the notice', async () => {
    const { router, worker } = renderApp('/dashboard');
    await screen.findByTitle('Sign Out');
    worker.session = 'ended';

    await click('Load public');

    expect(await screen.findByText('Continue with Google')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByText(SESSION_END_NOTICE)).toBeTruthy();
  });

  it('a page opened with a Session that has ended meanwhile says so', async () => {
    const { router } = renderApp('/records', 'ended');

    expect(await screen.findByText(SESSION_END_NOTICE)).toBeTruthy();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('a Sign-out leads to the LoginScreen without the notice', async () => {
    const { router, worker } = renderApp('/records');

    await signOutFromTheMenu();

    expect(await screen.findByText('Continue with Google')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.queryByText(SESSION_END_NOTICE)).toBeNull();
    expect(worker.requests).toContain('DELETE');
  });

  it('a Sign-out is no Session End when a check made meanwhile finds the Session gone', async () => {
    renderApp('/records');
    await screen.findByText('Records page');
    const held = holdAnswers();
    await signOutFromTheMenu();
    await comeBackToTheTab();
    expect(held.map(({ method }) => method)).toEqual(['DELETE', 'GET']);

    await held[1]!.answer(Response.json({ user: null }));
    await held[0]!.answer(new Response(null, { status: 204 }));

    expect(await screen.findByText('Continue with Google')).toBeTruthy();
    expect(screen.queryByText(SESSION_END_NOTICE)).toBeNull();
  });

  it('the latest of two checks counts, whatever order they are answered in', async () => {
    renderApp('/records');
    await screen.findByText('Records page');
    const held = holdAnswers();
    await comeBackToTheTab();
    await comeBackToTheTab();

    await held[0]!.answer(Response.json({ user: { ...syntheticUser } }));
    await held[1]!.answer(Response.json({ user: null }));

    expect(await screen.findByText(SESSION_END_NOTICE)).toBeTruthy();
  });

  it('a Sign-out in another tab is a Session End here on the next request', async () => {
    const { worker } = renderApp('/records');
    await screen.findByText('Records page');
    worker.session = null; // the other tab's Sign-out removed the cookie they share

    await comeBackToTheTab();

    expect(await screen.findByText(SESSION_END_NOTICE)).toBeTruthy();
  });

  it('a Sign-out in another window that was visible all along is a Session End here on focus', async () => {
    const { worker } = renderApp('/records');
    await screen.findByText('Records page');
    worker.session = null;

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(await screen.findByText(SESSION_END_NOTICE)).toBeTruthy();
  });

  it('a sign-in in another tab signs this one in, and the notice is gone', async () => {
    const { router, worker } = renderApp('/records', 'ended');
    await screen.findByText(SESSION_END_NOTICE);
    worker.session = syntheticUser;

    await comeBackToTheTab();

    expect(await screen.findByText('Public dashboard')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/dashboard');
    expect(screen.queryByText(SESSION_END_NOTICE)).toBeNull();
  });

  it('a reload after a Session End shows the LoginScreen without the notice', async () => {
    renderApp('/records', 'ended');
    expect(await screen.findByText(SESSION_END_NOTICE)).toBeTruthy();

    cleanup();
    renderApp('/login', null);

    expect(await screen.findByText('Continue with Google')).toBeTruthy();
    expect(screen.queryByText(SESSION_END_NOTICE)).toBeNull();
  });

  it('several refused requests at once redirect no more than one does, and show the notice once', async () => {
    // ProtectedRoute and SessionEndRedirect both replace to /login in one commit, which the User sees as one
    // LoginScreen; what must not happen is extra redirects per refused request
    async function arrivalsAfter(clicks: number) {
      const { router } = renderApp('/records');
      const load = await screen.findByText('Load records');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({ error: { code: 'SESSION_ENDED', message: 'x' } }, { status: 401 }),
        ),
      );
      const arrivals = countLoginArrivals(router);
      await act(async () => {
        for (let i = 0; i < clicks; i++) fireEvent.click(load);
      });
      expect(await screen.findAllByText(SESSION_END_NOTICE)).toHaveLength(1);
      cleanup();
      return arrivals.size;
    }

    expect(await arrivalsAfter(3)).toBe(await arrivalsAfter(1));
  });

  it('after a Session End the User can still leave the LoginScreen for the public dashboard', async () => {
    const { router } = renderApp('/records', 'ended');
    expect(await screen.findByText(SESSION_END_NOTICE)).toBeTruthy();

    await act(async () => {
      await router.navigate('/dashboard');
    });

    expect(screen.getByText('Public dashboard')).toBeTruthy();
  });
});

describe('Issue #239 — what does not end a Session', () => {
  it('a Lost Response: the User stays signed in on the page', async () => {
    const { worker } = renderApp('/records');
    await screen.findByText('Records page');
    worker.session = 'no answer';

    await click('Load records');
    await comeBackToTheTab();

    expect(screen.getByText('Records page')).toBeTruthy();
    expect(screen.queryByText(SESSION_END_NOTICE)).toBeNull();
  });

  it('a Lost Response while the page opens: it says so and can be tried again', async () => {
    const { router, worker } = renderApp('/records', 'no answer');
    expect((await screen.findByRole('alert')).textContent).toMatch('ไม่ได้รับคำตอบจากเซิร์ฟเวอร์');
    expect(router.state.location.pathname).toBe('/records');
    worker.session = syntheticUser;

    await click('ลองใหม่');

    expect(await screen.findByText('Records page')).toBeTruthy();
  });

  it('a Sign-out without an answer: the User is told it is not certain, and to repeat it', async () => {
    const { worker } = renderApp('/records');
    await screen.findByText('Records page');
    worker.session = 'no answer';

    await signOutFromTheMenu();

    expect(await screen.findByText(/ยังไม่แน่ใจว่าออกจากระบบแล้ว/)).toBeTruthy();
    expect(screen.getByText('Records page')).toBeTruthy();
  });

  it('a 401 from the GAS backend, which does not know the Session', async () => {
    renderApp('/records');

    await click('Load from GAS');

    expect(screen.getByText('Records page')).toBeTruthy();
    expect(screen.queryByText(SESSION_END_NOTICE)).toBeNull();
  });
});
