import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src/client'),
      '@shared': path.resolve(import.meta.dirname, 'src/shared'),
    },
  },
  test: {
    name: 'client',
    include: [
      'src/client/**/*.test.{ts,tsx}',
      'src/shared/**/*.test.ts',
      'e2e/**/*.test.ts',
      'cloudflare.config.test.ts',
      'scripts/**/*.test.ts',
    ],
  },
});
