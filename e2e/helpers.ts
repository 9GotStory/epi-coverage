import { expect, type BrowserContext, type Page } from '@playwright/test';
import { seedSession, type SyntheticAccount } from './localWorker';
import { SYNTHETIC_GAS_URL_PATTERN, classifyE2ERequest, isLoopbackHostname } from './networkPolicy';

/**
 * Sign-in, GAS API mocking and fail-closed loopback-only network isolation for E2E (Issues #93, #206, #239).
 * The Worker and its D1 are real and local; only features still on the GAS backend are mocked, at the
 * browser boundary and with synthetic fixtures.
 */

/** Gives the browser a cookie as the Worker sets it. */
export async function addWorkerCookie(context: BrowserContext, name: string, value: string) {
  await context.addCookies([
    {
      name: `__Host-${name}`,
      value,
      domain: '127.0.0.1',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
}

/** Signs the browser in: seeds a Session in the local D1 and gives the browser its cookie. */
export async function signInAs(context: BrowserContext, user: SyntheticAccount) {
  await addWorkerCookie(context, 'epi_session', seedSession(user));
}

export type MockHandlers = Record<string, (payload: Record<string, unknown>) => unknown>;

/** ดักทุก call ไปยัง synthetic GAS endpoint (/e2e-gas) แล้วตอบด้วย fixture */
export async function mockGasApi(page: Page, handlers: MockHandlers) {
  const seenActions: string[] = [];
  await page.route(SYNTHETIC_GAS_URL_PATTERN, (route) => {
    const url = new URL(route.request().url());
    let action = url.searchParams.get('action') || '';
    let payload: Record<string, unknown> = {};
    const body = route.request().postData();
    if (body) {
      try {
        payload = JSON.parse(body);
      } catch {
        /* ไม่ใช่ JSON — ใช้ query เพียงอย่างเดียว */
      }
      action = action || String(payload.action ?? '');
    }
    seenActions.push(action);
    const handler = handlers[action];
    if (!handler) {
      return route.fulfill({
        json: { status: 400, data: { error: `e2e mock: action ที่ยังไม่ได้กำหนด fixture → ${action}` } },
      });
    }
    return route.fulfill({ json: { status: 200, data: handler(payload) } });
  });
  return { seenActions };
}

export interface LoopbackNetworkGuard {
  blockedRequests: string[];
  assertNoBlockedRequests: () => void;
  assertNoPolicyViolations: () => void;
}

/**
 * Enforces fail-closed loopback-only network isolation across an entire BrowserContext.
 * Page-level `mockGasApi` routes run with higher priority than context-level routes, so any
 * request that is neither loopback nor a synthetic fixture is immediately aborted and recorded to fail
 * the test on teardown. So is anything the app's Content Security Policy refused: a refused request
 * never reaches the route handler, and a refused script or style means the policy breaks the app.
 */
export async function installLoopbackNetworkGuard(
  context: BrowserContext,
): Promise<LoopbackNetworkGuard> {
  const blockedRequests: string[] = [];
  const policyViolations: string[] = [];

  // The event also covers what the browser does not log by itself, such as a refused `eval`
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(
        `Content Security Policy violation: ${event.effectiveDirective} ${event.blockedURI}`,
      );
    });
  });
  context.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) policyViolations.push(message.text());
  });

  await context.route('**/*', (route) => {
    const request = route.request();
    const url = request.url();
    const decision = classifyE2ERequest(url);

    if (decision === 'allow-loopback' || decision === 'allow-non-network') {
      return route.continue();
    }

    blockedRequests.push(`${request.method()} ${url}`);
    return route.abort('blockedbyclient');
  });

  await context.routeWebSocket(
    (url) => !isLoopbackHostname(url.hostname),
    (ws) => {
      blockedRequests.push(`WS ${ws.url()}`);
      ws.close();
    },
  );

  return {
    blockedRequests,
    assertNoBlockedRequests() {
      expect(
        blockedRequests,
        'External network requests are forbidden under loopback-only E2E isolation',
      ).toEqual([]);
    },
    assertNoPolicyViolations() {
      expect(policyViolations, 'The Content Security Policy refused something').toEqual([]);
    },
  };
}
