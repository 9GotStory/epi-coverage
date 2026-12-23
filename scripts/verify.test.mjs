import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EXPECTED_NODE_MAJOR,
  EXPECTED_PNPM_MAJOR,
  assertToolchainVersions,
  buildOfflineEnv,
  createVerifySteps,
  parseMajorVersion,
  runVerify,
} from './verify.mjs';

test('parseMajorVersion extracts major integer from plain and v-prefixed semver strings', () => {
  assert.equal(parseMajorVersion('26.13.0'), 26);
  assert.equal(parseMajorVersion('v26.0.0'), 26);
  assert.equal(parseMajorVersion('12.9.1\n'), 12);
  assert.equal(parseMajorVersion('26.0.0-rc.1'), 26);
  assert.equal(parseMajorVersion('26abc'), null);
  assert.equal(parseMajorVersion(''), null);
  assert.equal(parseMajorVersion('invalid'), null);
});

test('assertToolchainVersions passes for Node 26 LTS and pnpm 12', () => {
  assert.doesNotThrow(() => {
    assertToolchainVersions({
      nodeVersion: '26.13.0',
      pnpmVersion: '12.9.1',
      expectedNodeMajor: EXPECTED_NODE_MAJOR,
      expectedPnpmMajor: EXPECTED_PNPM_MAJOR,
    });
  });
});

test('assertToolchainVersions fails closed when Node or pnpm major mismatches', () => {
  assert.throws(
    () => assertToolchainVersions({ nodeVersion: '24.19.0', pnpmVersion: '12.9.1' }),
    /Node\.js 26/,
  );
  assert.throws(
    () => assertToolchainVersions({ nodeVersion: '26.13.0', pnpmVersion: '11.27.1' }),
    /pnpm 12/,
  );
  assert.throws(
    () => assertToolchainVersions({ nodeVersion: '26.13.0', pnpmVersion: '' }),
    /pnpm 12/,
  );
});

test('createVerifySteps preserves exact offline verification order without install commands', () => {
  const steps = createVerifySteps();
  assert.deepEqual(
    steps.map((step) => step.id),
    [
      'typecheck',
      'lint',
      'worker-test',
      'client-test',
      'build',
      'gas-test',
      'deploy-guards-test',
      'e2e',
    ],
  );

  for (const step of steps) {
    const joined = [step.command, ...step.args].join(' ');
    assert.doesNotMatch(joined, /\b(p?npm\s+(ci|i|install|add)|playwright\s+install)\b/i);
  }
});

test('buildOfflineEnv keeps pnpm, Playwright and the Cloudflare tooling offline without mutating input', () => {
  const baseEnv = { PATH: '/usr/bin' };
  const offlineEnv = buildOfflineEnv(baseEnv);

  assert.equal(offlineEnv.pnpm_config_offline, 'true');
  assert.equal(offlineEnv.CLOUDFLARE_CF_FETCH_ENABLED, 'false');
  assert.equal(offlineEnv.CF_SEND_TELEMETRY, 'false');
  assert.equal(offlineEnv.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, '1');
  assert.equal(offlineEnv.EPI_VERIFY_ACTIVE, '1');
  assert.equal(baseEnv.pnpm_config_offline, undefined);
  assert.equal(baseEnv.EPI_VERIFY_ACTIVE, undefined);
});

test('runVerify checks toolchain first and executes every step in order with offline env', () => {
  const executed = [];
  const logs = [];

  runVerify({
    nodeVersion: '26.13.0',
    getPnpmVersion: () => '12.9.1',
    baseEnv: { PATH: '/usr/bin' },
    log: (line) => logs.push(line),
    runStep: (step, options) => {
      executed.push({ id: step.id, command: step.command, args: step.args, env: options.env });
      return { status: 0 };
    },
  });

  assert.deepEqual(
    executed.map((entry) => entry.id),
    [
      'typecheck',
      'lint',
      'worker-test',
      'client-test',
      'build',
      'gas-test',
      'deploy-guards-test',
      'e2e',
    ],
  );
  assert.ok(executed.every((entry) => entry.env.pnpm_config_offline === 'true'));
  assert.ok(executed.every((entry) => entry.env.EPI_VERIFY_ACTIVE === '1'));
  assert.ok(logs.some((line) => line.includes('[verify] 1/9 Checking toolchain')));
  assert.ok(logs.some((line) => line.includes('Node.js 26.13.0') && line.includes('pnpm 12.9.1')));
});

test('runVerify aborts before running any step when toolchain check fails', () => {
  const executed = [];

  assert.throws(
    () =>
      runVerify({
        nodeVersion: '24.19.0',
        getPnpmVersion: () => '12.9.1',
        log: () => {},
        runStep: (step) => {
          executed.push(step.id);
          return { status: 0 };
        },
      }),
    /Node\.js 26/,
  );

  assert.deepEqual(executed, []);
});

test('runVerify fails closed on the first failing step without running later steps', () => {
  const executed = [];

  assert.throws(
    () =>
      runVerify({
        nodeVersion: '26.13.0',
        getPnpmVersion: () => '12.9.1',
        log: () => {},
        runStep: (step) => {
          executed.push(step.id);
          return { status: step.id === 'lint' ? 1 : 0 };
        },
      }),
    /"lint"/,
  );

  assert.deepEqual(executed, ['typecheck', 'lint']);
});
