import { expect, type BrowserContext, type Page } from '@playwright/test';
import { SYNTHETIC_GAS_URL_PATTERN, classifyE2ERequest, isLoopbackHostname } from './networkPolicy';

/**
 * Auth + API mocking + fail-closed loopback-only network isolation for E2E (Issues #93, #206)
 *
 * Production auth remains strictly Google OAuth (docs/spec.md §3.1). E2E mocks auth and GAS API
 * strictly at the browser boundary using synthetic fixtures, while blocking and failing on any
 * external network egress outside loopback (`localhost` / `127.0.0.1` / `[::1]`).
 */

/** ตัวตนจำลอง: หลอก AuthContext ผ่าน localStorage ก่อน app script ทำงาน (เส้นทาง boot เดิมของแอป) */
export async function signInAs(page: Page, user: Record<string, unknown>) {
  await page.addInitScript(
    ([mockUser]) => {
      localStorage.setItem('user', JSON.stringify(mockUser));
      localStorage.setItem('token', 'e2e-synthetic-session');
    },
    [user],
  );
}

export type MockHandlers = Record<string, (payload: Record<string, unknown>) => unknown>;

/** ดักทุก call ไปยัง synthetic GAS endpoint (https://e2e-mock.invalid/exec) แล้วตอบด้วย fixture */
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
}

/**
 * Enforces fail-closed loopback-only network isolation across an entire BrowserContext.
 * Page-level `mockGasApi` routes run with higher priority than context-level routes, so any
 * request that is neither loopback, nor a synthetic fixture, nor the offline GSI client stub
 * is immediately aborted and recorded to fail the test on teardown.
 */
export async function installLoopbackNetworkGuard(
  context: BrowserContext,
): Promise<LoopbackNetworkGuard> {
  const blockedRequests: string[] = [];

  await context.route('**/*', (route) => {
    const request = route.request();
    const url = request.url();
    const decision = classifyE2ERequest(url);

    if (decision === 'allow-loopback' || decision === 'allow-non-network') {
      return route.continue();
    }

    if (decision === 'stub-gsi-client') {
      return route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: '/* e2e offline synthetic stub for accounts.google.com/gsi/client */',
      });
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
  };
}
