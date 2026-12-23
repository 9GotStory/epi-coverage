// @vitest-environment jsdom
/**
 * First-time Setup (docs/features.md §1) — a person without an account chooses their Facility after
 * signing in with Google (Issue #240). What the Worker accepts is tested in src/worker/registration.test.ts.
 *
 * Seam: the real AuthProvider, FirstTimeSetup and PendingScreen in a memory router, under StrictMode as in the app,
 * with a fake Worker. Assertions are on what the person sees and on what is sent. All data is synthetic.
 */
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../../../shared/contexts/AuthContext';
import { LOST_RESPONSE_MESSAGE } from '../../../shared/lib/api';
import {
  fakeWorkerSession,
  syntheticUser,
  type SessionState,
} from '../../../shared/testing/fakeWorkerSession';
import { FirstTimeSetup } from './FirstTimeSetup';
import { PendingScreen } from './PendingScreen';

const FACILITIES = [
  { hoscode: '00588', hosname: 'สสอ. จำลอง' },
  { hoscode: '06422', hosname: 'รพ.สต. จำลอง' },
];

function renderSetup(facilities: typeof FACILITIES | null, session: SessionState = null) {
  const worker = fakeWorkerSession(session);
  worker.registration = facilities && { facilities };
  const router = createMemoryRouter(
    [
      { path: '/setup', element: <FirstTimeSetup /> },
      { path: '/pending', element: <PendingScreen /> },
      { path: '/login', element: <div>Login page</div> },
      { path: '/dashboard', element: <div>Dashboard page</div> },
    ],
    { initialEntries: ['/setup'] },
  );
  render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return worker;
}

const submitButton = () =>
  screen.findByRole<HTMLButtonElement>('button', { name: 'Submit Request' });

async function chooseAndSubmit(hoscode: string) {
  fireEvent.change(await screen.findByRole('combobox', { name: /Facility/ }), {
    target: { value: hoscode },
  });
  fireEvent.click(await submitButton());
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('First-time Setup', () => {
  it('offers the Facilities, with their codes', async () => {
    renderSetup(FACILITIES);

    expect(await screen.findByRole('option', { name: '[00588] สสอ. จำลอง' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '[06422] รพ.สต. จำลอง' })).toBeTruthy();
    expect((await submitButton()).disabled).toBe(true); // nothing is chosen yet
  });

  it('sends only the chosen Facility Code, then says that the account waits for approval', async () => {
    const worker = renderSetup(FACILITIES);

    await chooseAndSubmit('06422');

    expect(await screen.findByText('รอการอนุมัติ')).toBeTruthy();
    expect(worker.registered).toEqual([{ hoscode: '06422' }]);
  });

  it("shows the Worker's refusal, with the way back to sign-in", async () => {
    const worker = renderSetup(FACILITIES);
    worker.refuseRegistration = () =>
      Response.json(
        { error: { code: 'ALREADY_REGISTERED', message: 'Synthetic refusal' } },
        { status: 409 },
      );

    await chooseAndSubmit('06422');

    expect((await screen.findByRole('alert')).textContent).toBe('Synthetic refusal');
    expect(screen.getByRole('link', { name: 'Return to Login' }).getAttribute('href')).toBe(
      '/login',
    );
  });

  it('says so when no answer arrived: signing in again shows whether the account exists', async () => {
    const worker = renderSetup(FACILITIES);
    worker.refuseRegistration = () => {
      throw new TypeError('Failed to fetch');
    };

    await chooseAndSubmit('06422');

    expect((await screen.findByRole('alert')).textContent).toBe(LOST_RESPONSE_MESSAGE);
    expect(screen.getByRole('link', { name: 'Return to Login' })).toBeTruthy();
    // The outcome must be checked before the request is repeated (ADR-0018)
    expect((await submitButton()).disabled).toBe(true);
  });

  it('says so when there is no Facility to choose', async () => {
    renderSetup([]);

    expect(
      await screen.findByText('Failed to load facilities list. Please contact admin.'),
    ).toBeTruthy();
    expect((await submitButton()).disabled).toBe(true);
  });

  it('says so when the Facilities could not be read', async () => {
    renderSetup(FACILITIES, 'no answer');

    expect((await screen.findByRole('alert')).textContent).toBe(LOST_RESPONSE_MESSAGE);
    expect(screen.getByRole('link', { name: 'Return to Login' })).toBeTruthy();
  });

  it('goes to sign-in when nobody has just signed in with Google', async () => {
    renderSetup(null);
    expect(await screen.findByText('Login page')).toBeTruthy();
  });

  it('takes a signed-in User to the dashboard', async () => {
    renderSetup(null, syntheticUser);
    expect(await screen.findByText('Dashboard page')).toBeTruthy();
  });
});
