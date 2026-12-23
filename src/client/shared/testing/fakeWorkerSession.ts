import type { SessionUser } from '@shared/auth';
import { vi } from 'vitest';

/** Test support: the Worker's `/api/session` as this browser sees it, behind the global `fetch`. */
export const syntheticUser: SessionUser = {
  id: 'U-1',
  email: 'staff@example.test',
  name: 'Synthetic User',
  hoscode: '00001',
  role: 'user',
};

export type SessionState =
  | SessionUser // signed in
  | null // the browser holds no Session
  | 'ended' // the Worker refuses the Session the browser holds
  | 'no answer';

export function fakeWorkerSession(
  initial: SessionState,
  /** Everything else, that is the GAS backend until it is ported. */
  gas: (action: string) => unknown = () => ({
    status: 400,
    data: { error: 'synthetic: no data' },
  }),
) {
  const worker = { session: initial, requests: [] as string[] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== '/api/session') {
        return Response.json(gas(new URL(url).searchParams.get('action') ?? ''));
      }
      worker.requests.push(init?.method ?? 'GET');
      if (worker.session === 'no answer') throw new TypeError('Failed to fetch');
      if (init?.method === 'DELETE') {
        worker.session = null;
        return new Response(null, { status: 204 });
      }
      if (worker.session === 'ended') {
        worker.session = null; // the 401 also removes the cookie
        return Response.json(
          { error: { code: 'SESSION_ENDED', message: 'synthetic' } },
          { status: 401 },
        );
      }
      return Response.json({ user: worker.session });
    }),
  );
  return worker;
}
