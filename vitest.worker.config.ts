import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: true,
      miniflare: {
        // An empty database, in which a test restores a backup
        d1Databases: ['RESTORED'],
        bindings: {
          TEST_MIGRATIONS: migrations,
          GOOGLE_CLIENT_ID: 'synthetic-client.apps.example.test',
          GOOGLE_CLIENT_SECRET: 'synthetic-client-secret',
          HDC_ZIP_PASSWORD: 'synthetic-zip-password',
          FIRST_SUPERADMIN_EMAIL: 'first.superadmin@example.test',
        },
      },
    }),
  ],
  resolve: {
    alias: { '@shared': path.resolve(import.meta.dirname, 'src/shared') },
  },
  test: {
    name: 'worker',
    include: ['src/worker/**/*.test.ts'],
    setupFiles: ['src/worker/test/apply-migrations.ts'],
  },
});
