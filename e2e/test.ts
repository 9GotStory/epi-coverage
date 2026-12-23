import { test as base, expect } from '@playwright/test';
import { installLoopbackNetworkGuard } from './helpers';

/**
 * Shared Playwright test fixture enforcing fail-closed loopback-only network isolation (Issue #206).
 * Every E2E spec imports `test` and `expect` from here so external network requests always fail the test.
 */
export const test = base.extend({
  context: async ({ context }, provide) => {
    const guard = await installLoopbackNetworkGuard(context);
    await provide(context);
    guard.assertNoBlockedRequests();
    guard.assertNoPolicyViolations();
  },
});

export { expect };
