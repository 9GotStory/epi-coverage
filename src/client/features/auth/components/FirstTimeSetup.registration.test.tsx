// @vitest-environment jsdom
/**
 * First-Time Setup (docs/features.md §1) — an account that is not registered yet can register.
 *
 * Before this fix the setup page asked `getFacilities`, an action that needs a Session, for an account
 * that has none: the answer was 401, the Facility list stayed empty and nobody could register. It also
 * sent the identity (`id`, `google_id`, `email`, `name`) from browser state for the server to store.
 *
 * Seam: the rendered flow — the real AuthProvider, LoginScreen and FirstTimeSetup in a memory router, under
 * StrictMode as in the app. The global `fetch` is stubbed per API action and Google sign-in is mocked.
 * Assertions are on what the account holder sees and on what is sent. All data is synthetic.
 */
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../../../shared/contexts/AuthContext';
import { clearRegistrationToken } from '../registrationToken';
import { LoginScreen } from './LoginScreen';
import { FirstTimeSetup } from './FirstTimeSetup';

vi.hoisted(() => vi.stubEnv('VITE_GAS_API_URL', 'https://example.test/exec'));

type GoogleLoginOptions = {
  onSuccess: (token: { access_token: string }) => Promise<void>;
};
const google = vi.hoisted(() => ({ options: {} as GoogleLoginOptions }));
vi.mock('@react-oauth/google', () => ({
  useGoogleLogin: (options: GoogleLoginOptions) => {
    google.options = options;
    return () => {};
  },
}));

const NEW_ACCOUNT_ANSWER = {
  success: true,
  isNewUser: true,
  googleData: { sub: 'synthetic-sub', email: 'nurse@example.test', name: 'Synthetic Nurse' },
  facilities: [
    { hoscode: '00588', hosname: 'สสอ. จำลอง' },
    { hoscode: '06422', hosname: 'รพ.สต. จำลอง' },
  ],
};

let answers: Record<string, unknown>;
let requests: Array<Record<string, unknown>>;

function renderApp(initialEntry = '/login') {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <LoginScreen /> },
      { path: '/setup', element: <FirstTimeSetup /> },
      { path: '/pending', element: <div>Pending page</div> },
    ],
    { initialEntries: [initialEntry] },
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

async function signInWithGoogle() {
  await act(async () => {
    await google.options.onSuccess({ access_token: 'synthetic-google-token' });
  });
}

async function chooseFacilityAndSubmit(hoscode: string) {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: hoscode } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Submit Request' }));
  });
}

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

beforeEach(() => {
  answers = { loginWithGoogle: NEW_ACCOUNT_ANSWER, createUser: { success: true } };
  requests = [];
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      requests.push(body);
      // Anything but the two public actions answers as the server does for a request without a Session
      const data = answers[body.action];
      return {
        ok: true,
        status: 200,
        json: async () =>
          data === undefined
            ? { status: 401, data: { error: 'Unauthorized: No token provided' } }
            : { status: 200, data },
      };
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  clearRegistrationToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('First-Time Setup — an account that is not registered yet', () => {
  it('is offered the Facilities that came with its sign-in, without a request that needs a Session', async () => {
    renderApp();

    await signInWithGoogle();

    expect(screen.getByText('Complete Profile')).toBeTruthy();
    expect(screen.getByRole('option', { name: '[00588] สสอ. จำลอง' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '[06422] รพ.สต. จำลอง' })).toBeTruthy();
    expect(requests.map((request) => request.action)).toEqual(['loginWithGoogle']);
    expect(screen.queryByText(/Unauthorized/)).toBeNull();
  });

  it('registers with its Google token and the chosen Facility Code only — no identity, id, role or status', async () => {
    renderApp();
    await signInWithGoogle();

    await chooseFacilityAndSubmit('06422');

    expect(requests[1]).toEqual({
      action: 'createUser',
      accessToken: 'synthetic-google-token',
      hoscode: '06422',
    });
    expect(screen.getByText('Pending page')).toBeTruthy();
    expect(localStorage.getItem('token')).toBeNull();
  });

  it("shows the server's refusal and stays on the page", async () => {
    answers.createUser = { success: false, error: 'This Google account is already registered.' };
    renderApp();
    await signInWithGoogle();

    await chooseFacilityAndSubmit('06422');

    expect(screen.getByText('This Google account is already registered.')).toBeTruthy();
    expect(screen.queryByText('Pending page')).toBeNull();
  });

  it('says so when the sign-in offered no Facility', async () => {
    answers.loginWithGoogle = { ...NEW_ACCOUNT_ANSWER, facilities: [] };
    renderApp();

    await signInWithGoogle();

    expect(screen.getByText('Failed to load facilities list. Please contact admin.')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Submit Request' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('goes back to sign-in when the page is opened without a sign-in that found no account', async () => {
    renderApp('/setup');

    expect(await screen.findByText(/Google/)).toBeTruthy();
    expect(screen.queryByText('Complete Profile')).toBeNull();
    expect(requests).toEqual([]);
  });

  it('drops the held Google token when a later sign-in finds an account', async () => {
    renderApp();
    await signInWithGoogle();
    cleanup();
    answers.loginWithGoogle = {
      success: true,
      isNewUser: false,
      status: 'pending',
      user: { id: 'U-1', status: 'pending' },
    };
    renderApp();
    await signInWithGoogle();
    expect(screen.getByText('Pending page')).toBeTruthy();
    cleanup();

    renderApp('/setup');

    expect(screen.queryByText('Complete Profile')).toBeNull();
  });

  it('does not keep the Google token for a second registration after the first succeeded', async () => {
    renderApp();
    await signInWithGoogle();
    await chooseFacilityAndSubmit('06422');
    cleanup();

    renderApp('/setup');

    expect(screen.queryByText('Complete Profile')).toBeNull();
  });
});
