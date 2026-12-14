import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EXPECTED_NODE_MAJOR,
  EXPECTED_NPM_MAJOR,
  assertToolchainVersions,
  buildOfflineEnv,
  createVerifySteps,
  parseMajorVersion,
  runVerify,
} from './verify.mjs';

test('parseMajorVersion extracts major integer from plain and v-prefixed semver strings', () => {
  assert.equal(parseMajorVersion('26.13.0'), 26);
  assert.equal(parseMajorVersion('v26.0.0'), 26);
  assert.equal(parseMajorVersion('11.20.0\n'), 11);
  assert.equal(parseMajorVersion('26.0.0-rc.1'), 26);
  assert.equal(parseMajorVersion('26abc'), null);
  assert.equal(parseMajorVersion(''), null);
  assert.equal(parseMajorVersion('invalid'), null);
});

test('assertToolchainVersions passes for Node 26 LTS and npm 11', () => {
  assert.doesNotThrow(() => {
    assertToolchainVersions({
      nodeVersion: '26.13.0',
      npmVersion: '11.20.0',
      expectedNodeMajor: EXPECTED_NODE_MAJOR,
      expectedNpmMajor: EXPECTED_NPM_MAJOR,
    });
  });
});

test('assertToolchainVersions fails closed when Node or npm major mismatches', () => {
  assert.throws(
    () => assertToolchainVersions({ nodeVersion: '24.19.0', npmVersion: '11.20.0' }),
    /Node\.js 26/
  );
  assert.throws(
    () => assertToolchainVersions({ nodeVersion: '26.13.0', npmVersion: '10.9.2' }),
    /npm 11/
  );
  assert.throws(
    () => assertToolchainVersions({ nodeVersion: '26.13.0', npmVersion: '' }),
    /npm 11/
  );
});

test('createVerifySteps preserves exact offline verification order without install commands', () => {
  const steps = createVerifySteps();
  assert.deepEqual(
    steps.map((step) => step.id),
    [
      'frontend-typecheck',
      'frontend-lint',
      'frontend-test',
      'frontend-build',
      'backend-test',
      'deploy-guards-test',
      'frontend-e2e',
    ]
  );

  for (const step of steps) {
    const joined = [step.command, ...step.args].join(' ');
    assert.doesNotMatch(joined, /\b(npm\s+(ci|install)|playwright\s+install)\b/i);
  }
});

test('buildOfflineEnv enforces offline npm and skips Playwright downloads without mutating input', () => {
  const baseEnv = { PATH: '/usr/bin' };
  const offlineEnv = buildOfflineEnv(baseEnv);

  assert.equal(offlineEnv.npm_config_offline, 'true');
  assert.equal(offlineEnv.npm_config_update_notifier, 'false');
  assert.equal(offlineEnv.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, '1');
  assert.equal(offlineEnv.EPI_VERIFY_ACTIVE, '1');
  assert.equal(baseEnv.npm_config_offline, undefined);
  assert.equal(baseEnv.EPI_VERIFY_ACTIVE, undefined);
});

test('runVerify checks toolchain first and executes every step in order with offline env', () => {
  const executed = [];
  const logs = [];

  runVerify({
    nodeVersion: '26.13.0',
    getNpmVersion: () => '11.20.0',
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
      'frontend-typecheck',
      'frontend-lint',
      'frontend-test',
      'frontend-build',
      'backend-test',
      'deploy-guards-test',
      'frontend-e2e',
    ]
  );
  assert.ok(executed.every((entry) => entry.env.npm_config_offline === 'true'));
  assert.ok(executed.every((entry) => entry.env.EPI_VERIFY_ACTIVE === '1'));
  assert.ok(logs.some((line) => line.includes('[verify] 1/8 Checking toolchain')));
  assert.ok(logs.some((line) => line.includes('Node.js 26.13.0') && line.includes('npm 11.20.0')));
});

test('runVerify aborts before running any step when toolchain check fails', () => {
  const executed = [];

  assert.throws(
    () =>
      runVerify({
        nodeVersion: '24.19.0',
        getNpmVersion: () => '11.20.0',
        log: () => {},
        runStep: (step) => {
          executed.push(step.id);
          return { status: 0 };
        },
      }),
    /Node\.js 26/
  );

  assert.deepEqual(executed, []);
});

test('runVerify fails closed on the first failing step without running later steps', () => {
  const executed = [];

  assert.throws(
    () =>
      runVerify({
        nodeVersion: '26.13.0',
        getNpmVersion: () => '11.20.0',
        log: () => {},
        runStep: (step) => {
          executed.push(step.id);
          return { status: step.id === 'frontend-lint' ? 1 : 0 };
        },
      }),
    /frontend-lint/
  );

  assert.deepEqual(executed, ['frontend-typecheck', 'frontend-lint']);
});
