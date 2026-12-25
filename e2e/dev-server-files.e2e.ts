import { expect, test } from './test';

/**
 * The repository root is the Vite root, and it holds untracked files with real health data
 * (EPI-*YEAR.json) and secrets (.dev.vars). The dev server must refuse everything there except the app.
 * Tracked files stand in for the sensitive ones.
 */
test.describe('dev server', () => {
  test.use({ baseURL: 'http://127.0.0.1:5198' });

  for (const file of ['/package.json', '/scripts/provision.sh']) {
    for (const path of [file, `${file}?raw`, `${file}?import`, `/@fs${process.cwd()}${file}`]) {
      test(`refuses ${path.replace(process.cwd(), '<repo>')}`, async ({ request }) => {
        const response = await request.get(path);

        expect(response.status()).toBe(403);
        expect(await response.text()).not.toMatch(/packageManager|A wizard walks a human/);
      });
    }
  }
});
