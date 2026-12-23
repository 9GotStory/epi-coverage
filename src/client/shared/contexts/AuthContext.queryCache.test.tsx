/** @vitest-environment jsdom */
/**
 * Issue #200 (#197, ADR-0014) — the browser drops every cached API read when the signed-in
 * state changes: sign-in, Sign-out and Session End (CONTEXT.md §51).
 *
 * Without this, a Facility Breakdown (CONTEXT.md §57) fetched while signed in stays on the
 * public /dashboard after Sign-out, and a signed-out summary stays on screen after sign-in.
 *
 * Seam: `AuthProvider` inside a `QueryClientProvider`, with a fake Worker Session. A sign-in redirects
 * the whole page (Issue #239), so an open tab meets one only when it happened in another tab. All
 * fixtures are synthetic; no real accounts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fetchSession } from '../lib/api';
import { fakeWorkerSession, syntheticUser, type SessionState } from '../testing/fakeWorkerSession';
import { AuthProvider, useAuth } from './AuthContext';

const SUMMARY_KEY = ['dashboardSummaries', 2569, 'all'];

function WhoIsSignedIn() {
  const { user, isLoading, logout } = useAuth();
  return (
    <button type="button" onClick={() => logout()}>
      {isLoading ? 'loading' : (user?.id ?? 'nobody')}
    </button>
  );
}

/** An open tab that knows who is signed in and has read a summary. */
async function openTab(session: SessionState) {
  const worker = fakeWorkerSession(session);
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <WhoIsSignedIn />
      </AuthProvider>
    </QueryClientProvider>,
  );
  await screen.findByText(session === syntheticUser ? 'U-1' : 'nobody');
  client.setQueryData(SUMMARY_KEY, [{ id: 'Epi_1_Year_2569_all' }]);
  return { client, worker };
}

const comeBackToTheTab = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Issue #200 — cached API reads do not survive a change of signed-in state', () => {
  it('clears the cache on sign-in', async () => {
    const { client, worker } = await openTab(null);
    worker.session = syntheticUser;
    await comeBackToTheTab();
    expect(screen.getByText('U-1')).toBeTruthy();
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined();
  });

  it('clears the cache on Sign-out', async () => {
    const { client } = await openTab(syntheticUser);
    await act(async () => screen.getByRole('button').click());
    expect(screen.getByText('nobody')).toBeTruthy();
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined();
  });

  it('clears the cache on Session End', async () => {
    const { client, worker } = await openTab(syntheticUser);
    worker.session = 'ended';
    await act(async () => {
      await fetchSession().catch(() => {});
    });
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined();
  });

  it('clears the cache on a Session End that is the first answer after a Lost Response', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client, worker } = await openTab('no answer');
    worker.session = 'ended';
    await comeBackToTheTab();
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined();
  });

  it('clears the cache when another User signed in meanwhile', async () => {
    const { client, worker } = await openTab(syntheticUser);
    worker.session = { ...syntheticUser, id: 'U-2' };
    await comeBackToTheTab();
    expect(screen.getByText('U-2')).toBeTruthy();
    expect(client.getQueryData(SUMMARY_KEY)).toBeUndefined();
  });

  it('keeps the cache while the same User stays signed in', async () => {
    const { client } = await openTab(syntheticUser);
    await comeBackToTheTab();
    expect(client.getQueryData(SUMMARY_KEY)).toBeDefined();
  });
});
