import { apiErrorSchema } from '@shared/apiError';
import { sessionAnswerSchema, type SessionUser } from '@shared/auth';
import {
  registrationAnswerSchema,
  type RegistrationAnswer,
  type RegistrationRequest,
} from '@shared/registration';

/** The only module that talks to a backend. */

export const LOST_RESPONSE_MESSAGE =
  'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ — คำขออาจทำงานสำเร็จแล้ว โปรดตรวจสอบก่อนทำซ้ำ';

/**
 * A Lost Response (CONTEXT.md §50): the server may have received and run the request, but its answer
 * never arrived. The User stays signed in; the outcome is unknown, so the caller must check it before
 * repeating the request.
 */
export class LostResponseError extends Error {
  constructor(message = LOST_RESPONSE_MESSAGE) {
    super(message);
    this.name = 'LostResponseError';
  }
}

/**
 * Issue #217: the server answered, and its answer is an error. The request was refused, so its outcome is known.
 * Any other failure means no answer from the server arrived.
 */
export class ServerAnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServerAnswerError';
  }
}

async function sendRequest(url: string, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch {
    throw new LostResponseError();
  }
}

/** Sends one request to the Worker and returns its JSON body, or `undefined` for a 204. */
async function callWorker(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: object,
): Promise<unknown> {
  const response = await sendRequest(path, {
    method,
    ...(body && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (response.status === 204) return undefined;

  // The Worker always answers JSON of a known shape, so anything else is not its answer
  const answer: unknown = await response.json().catch(() => {
    throw new LostResponseError();
  });
  if (response.ok) return answer;

  const refusal = apiErrorSchema.safeParse(answer);
  if (!refusal.success) throw new LostResponseError();
  // Issue #239: the one status that means a Session End; AuthContext listens
  if (response.status === 401) window.dispatchEvent(new Event('auth:unauthorized'));
  throw new ServerAnswerError(refusal.data.error.message);
}

/** The signed-in User, or `null` when this browser holds no Session. */
export async function fetchSession(): Promise<SessionUser | null> {
  const answer = sessionAnswerSchema.safeParse(await callWorker('GET', '/api/session'));
  if (!answer.success) throw new LostResponseError();
  return answer.data.user;
}

export async function signOut(): Promise<void> {
  await callWorker('DELETE', '/api/session');
}

/** What a new person can register into, or `null` when nobody has just signed in with Google. */
export async function fetchRegistration(): Promise<RegistrationAnswer['registration']> {
  const answer = registrationAnswerSchema.safeParse(await callWorker('GET', '/api/registration'));
  if (!answer.success) throw new LostResponseError();
  return answer.data.registration;
}

export async function register(hoscode: string): Promise<void> {
  const request: RegistrationRequest = { hoscode };
  await callWorker('POST', '/api/registration', request);
}

const GAS_URL = import.meta.env.VITE_GAS_API_URL;

/**
 * The GAS backend, for features that are not ported to the Worker yet. It knows nothing of the Worker's
 * Session, so it refuses every action that needs one, and its 401 is not a Session End.
 */
export async function fetchApi(action: string, payload: object = {}) {
  if (!GAS_URL) {
    throw new Error('VITE_GAS_API_URL is missing in .env');
  }

  try {
    // text/plain avoids a CORS preflight, which GAS cannot answer
    const response = await sendRequest(`${GAS_URL}?action=${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({ action, ...payload }),
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();

    if (data.status && data.status !== 200) {
      throw new ServerAnswerError(data.data?.error || `API returned status ${data.status}`);
    }

    return data;
  } catch (error) {
    console.error(`API Error (${action}):`, error);
    throw error;
  }
}
