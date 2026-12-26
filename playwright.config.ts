import { defineConfig } from '@playwright/test';
import { E2E_STATE_DIR, LOCAL_D1_ID } from './e2e/localWorker';

/**
 * E2E against the local Worker and a local D1 with synthetic data (Issues #93, #239):
 * - the app specs run on the production build, so its Content Security Policy is in force;
 * - a spec signs in by seeding a Session in that database (e2e/localWorker.ts);
 * - spec files end in .e2e.ts so that Vitest does not collect them.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 30_000,
  // One at a time: a seed writes the Worker's SQLite file from a process of its own, and a write by the
  // Worker for another spec at that moment fails with SQLITE_BUSY (Issue #299)
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: 'http://127.0.0.1:5199',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: [
        `rm -rf ${E2E_STATE_DIR}`,
        `pnpm exec cf d1 migrations apply ${LOCAL_D1_ID} --local --persist-to ${E2E_STATE_DIR}`,
        'pnpm build',
        'pnpm preview --host 127.0.0.1 --port 5199 --strictPort',
      ].join(' && '),
      url: 'http://127.0.0.1:5199/api/health',
      timeout: 120_000,
      // Always a fresh build and database: a server left running would test old code
      reuseExistingServer: false,
      env: { E2E_STATE_DIR },
    },
    {
      // Only for dev-server-files.e2e.ts
      command: 'pnpm dev --host 127.0.0.1 --port 5198 --strictPort',
      url: 'http://127.0.0.1:5198',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
