import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXPECTED_NODE_MAJOR = 26;
export const EXPECTED_PNPM_MAJOR = 12;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

export function getPnpmCommand(platform = process.platform) {
  return platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
}

export function parseMajorVersion(rawVersion) {
  if (typeof rawVersion !== 'string') return null;
  const trimmed = rawVersion.trim().replace(/^v/i, '');
  const match = /^(\d+)(?:\.\d+\.\d+(?:[-+].*)?)?$/.exec(trimmed);
  if (!match) return null;
  return Number.parseInt(match[1], 10);
}

export function readNvmrcNodeMajor(repoRoot = REPO_ROOT) {
  const nvmrcPath = path.join(repoRoot, '.nvmrc');
  const raw = readFileSync(nvmrcPath, 'utf8');
  const major = parseMajorVersion(raw);
  if (major === null) {
    throw new Error(`Invalid .nvmrc version at ${nvmrcPath}: ${JSON.stringify(raw.trim())}`);
  }
  return major;
}

export function assertToolchainVersions({
  nodeVersion,
  pnpmVersion,
  expectedNodeMajor = EXPECTED_NODE_MAJOR,
  expectedPnpmMajor = EXPECTED_PNPM_MAJOR,
}) {
  const actualNodeMajor = parseMajorVersion(nodeVersion);
  if (actualNodeMajor !== expectedNodeMajor) {
    throw new Error(
      `Unsupported Node.js version (${nodeVersion || 'unknown'}). Expected Node.js ${expectedNodeMajor}.x Active LTS (see .nvmrc).`,
    );
  }

  const actualPnpmMajor = parseMajorVersion(pnpmVersion);
  if (actualPnpmMajor !== expectedPnpmMajor) {
    throw new Error(
      `Unsupported pnpm version (${pnpmVersion || 'unknown'}). Expected pnpm ${expectedPnpmMajor}.x (see package.json engines).`,
    );
  }
}

export function buildOfflineEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    pnpm_config_offline: 'true',
    // Without these, local Workers tooling calls Cloudflare for request metadata and telemetry.
    CLOUDFLARE_CF_FETCH_ENABLED: 'false',
    CF_SEND_TELEMETRY: 'false',
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
    EPI_VERIFY_ACTIVE: '1',
  };
}

export function createVerifySteps({ pnpmCommand = getPnpmCommand() } = {}) {
  return [
    {
      id: 'typecheck',
      label: 'TypeScript typecheck (client, Worker, tooling)',
      command: pnpmCommand,
      args: ['run', 'typecheck'],
    },
    {
      id: 'lint',
      label: 'ESLint and Prettier check',
      command: pnpmCommand,
      args: ['run', 'check:style'],
    },
    {
      id: 'worker-test',
      label: 'Worker HTTP tests against a local D1',
      command: pnpmCommand,
      args: ['run', 'test:worker'],
    },
    {
      id: 'client-test',
      label: 'Client and config Vitest suite',
      command: pnpmCommand,
      args: ['run', 'test:client'],
    },
    {
      id: 'build',
      label: 'Production build (Worker and client)',
      command: pnpmCommand,
      args: ['run', 'build'],
    },
    {
      id: 'gas-test',
      label: 'GAS unit & contract tests (node --test)',
      command: pnpmCommand,
      args: ['run', 'test:gas'],
    },
    {
      id: 'deploy-guards-test',
      label: 'GAS deployment guard tests (mock-only, non-circular)',
      command: pnpmCommand,
      args: ['run', 'test:deploy-guards'],
    },
    {
      id: 'e2e',
      label: 'Playwright E2E (loopback-only isolation)',
      command: pnpmCommand,
      args: ['run', 'test:e2e'],
    },
  ];
}

function defaultGetPnpmVersion({ pnpmCommand, env, cwd }) {
  const result = spawnSync(pnpmCommand, ['--version'], {
    cwd,
    env,
    encoding: 'utf8',
  });
  if (result.error) {
    throw new Error(`Failed to execute ${pnpmCommand} --version: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `${pnpmCommand} --version exited with status ${result.status}: ${(result.stderr || '').trim()}`,
    );
  }
  return (result.stdout || '').trim();
}

function defaultRunStep(step, { cwd, env }) {
  const result = spawnSync(step.command, step.args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw new Error(`Step "${step.id}" failed to launch: ${result.error.message}`);
  }
  return { status: result.status ?? 1, signal: result.signal ?? null };
}

export function runVerify({
  repoRoot = REPO_ROOT,
  nodeVersion = process.versions.node,
  expectedNodeMajor = readNvmrcNodeMajor(repoRoot),
  expectedPnpmMajor = EXPECTED_PNPM_MAJOR,
  pnpmCommand = getPnpmCommand(),
  baseEnv = process.env,
  getPnpmVersion,
  steps,
  runStep = defaultRunStep,
  log = console.log,
} = {}) {
  const env = buildOfflineEnv(baseEnv);
  const pnpmVersion = getPnpmVersion
    ? getPnpmVersion({ pnpmCommand, env, cwd: repoRoot })
    : defaultGetPnpmVersion({ pnpmCommand, env, cwd: repoRoot });

  const resolvedSteps = steps ?? createVerifySteps({ pnpmCommand });
  const total = resolvedSteps.length + 1;

  log(
    `[verify] 1/${total} Checking toolchain (expected Node.js ${expectedNodeMajor}.x, pnpm ${expectedPnpmMajor}.x)...`,
  );
  assertToolchainVersions({
    nodeVersion,
    pnpmVersion,
    expectedNodeMajor,
    expectedPnpmMajor,
  });
  log(`[verify] Toolchain OK: Node.js ${nodeVersion}, pnpm ${pnpmVersion}`);

  for (let index = 0; index < resolvedSteps.length; index += 1) {
    const step = resolvedSteps[index];
    const stepNumber = index + 2;
    log(`\n[verify] ${stepNumber}/${total} ${step.label}...`);
    const result = runStep(step, { cwd: repoRoot, env });
    if (!result || result.status !== 0) {
      const detail = result?.signal
        ? `signal ${result.signal}`
        : `exit code ${result?.status ?? 'unknown'}`;
      throw new Error(`Verification step "${step.id}" failed (${detail}).`);
    }
  }

  log(`\n[verify] All ${total} offline verification steps passed.`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  try {
    runVerify();
  } catch (error) {
    console.error(`\n[verify] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
