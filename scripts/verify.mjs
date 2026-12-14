import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXPECTED_NODE_MAJOR = 26;
export const EXPECTED_NPM_MAJOR = 11;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

export function getNpmCommand(platform = process.platform) {
  return platform === 'win32' ? 'npm.cmd' : 'npm';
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
  npmVersion,
  expectedNodeMajor = EXPECTED_NODE_MAJOR,
  expectedNpmMajor = EXPECTED_NPM_MAJOR,
}) {
  const actualNodeMajor = parseMajorVersion(nodeVersion);
  if (actualNodeMajor !== expectedNodeMajor) {
    throw new Error(
      `Unsupported Node.js version (${nodeVersion || 'unknown'}). Expected Node.js ${expectedNodeMajor}.x Active LTS (see .nvmrc).`
    );
  }

  const actualNpmMajor = parseMajorVersion(npmVersion);
  if (actualNpmMajor !== expectedNpmMajor) {
    throw new Error(
      `Unsupported npm version (${npmVersion || 'unknown'}). Expected npm ${expectedNpmMajor}.x (see package.json engines).`
    );
  }
}

export function buildOfflineEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false',
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
    EPI_VERIFY_ACTIVE: '1',
  };
}

export function createVerifySteps({ npmCommand = getNpmCommand() } = {}) {
  return [
    {
      id: 'frontend-typecheck',
      label: 'Frontend TypeScript typecheck (tsc -b)',
      command: npmCommand,
      args: ['--prefix', 'frontend', 'run', 'typecheck'],
    },
    {
      id: 'frontend-lint',
      label: 'Frontend canonical Oxlint (full scope)',
      command: npmCommand,
      args: ['--prefix', 'frontend', 'run', 'lint'],
    },
    {
      id: 'frontend-test',
      label: 'Frontend Vitest unit & integration suite',
      command: npmCommand,
      args: ['--prefix', 'frontend', 'test'],
    },
    {
      id: 'frontend-build',
      label: 'Frontend production build (tsc -b && vite build)',
      command: npmCommand,
      args: ['--prefix', 'frontend', 'run', 'build'],
    },
    {
      id: 'backend-test',
      label: 'Backend GAS unit & contract tests (node --test)',
      command: npmCommand,
      args: ['--prefix', 'backend', 'test'],
    },
    {
      id: 'deploy-guards-test',
      label: 'GAS deployment guard tests (mock-only, non-circular)',
      command: npmCommand,
      args: ['run', 'test:deploy-guards'],
    },
    {
      id: 'frontend-e2e',
      label: 'Frontend Playwright E2E (3 specs, loopback-only isolation)',
      command: npmCommand,
      args: ['--prefix', 'frontend', 'run', 'test:e2e'],
    },
  ];
}

function defaultGetNpmVersion({ npmCommand, env, cwd }) {
  const result = spawnSync(npmCommand, ['--version'], {
    cwd,
    env,
    encoding: 'utf8',
  });
  if (result.error) {
    throw new Error(`Failed to execute ${npmCommand} --version: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `${npmCommand} --version exited with status ${result.status}: ${(result.stderr || '').trim()}`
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
  expectedNpmMajor = EXPECTED_NPM_MAJOR,
  npmCommand = getNpmCommand(),
  baseEnv = process.env,
  getNpmVersion,
  steps,
  runStep = defaultRunStep,
  log = console.log,
} = {}) {
  const env = buildOfflineEnv(baseEnv);
  const npmVersion = getNpmVersion
    ? getNpmVersion({ npmCommand, env, cwd: repoRoot })
    : defaultGetNpmVersion({ npmCommand, env, cwd: repoRoot });

  const resolvedSteps = steps ?? createVerifySteps({ npmCommand });
  const total = resolvedSteps.length + 1;

  log(`[verify] 1/${total} Checking toolchain (expected Node.js ${expectedNodeMajor}.x, npm ${expectedNpmMajor}.x)...`);
  assertToolchainVersions({
    nodeVersion,
    npmVersion,
    expectedNodeMajor,
    expectedNpmMajor,
  });
  log(`[verify] Toolchain OK: Node.js ${nodeVersion}, npm ${npmVersion}`);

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

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  try {
    runVerify();
  } catch (error) {
    console.error(`\n[verify] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
