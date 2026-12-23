import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

export const GAS_DEPLOYED_TAG = 'gas-deployed';
export const REQUIRED_CLASPIGNORE_PATTERNS = [
  'node_modules/',
  'package.json',
  'package-lock.json',
  '**/*.d.ts',
  'tests/',
  '**/*.test.*',
  '**/*.spec.*',
  'deploy.sh',
  'deploy.config.sh',
  '.clasp*.json',
  '.impeccable/',
  '**/*.md',
  '.env',
  '.env.*',
];

const DEPLOYMENT_ID_RE = /^AKfyc[A-Za-z0-9_-]+$/;
const FULL_SHA_RE = /^[0-9a-f]{40}$/;
const SCRIPT_ID_RE = /^[A-Za-z0-9_-]{10,}$/;

const FORBIDDEN_SRC_FILE_PATTERNS = [
  /(^|\/)\.impeccable(\/|$)/i,
  /(^|\/)\.remote-check(\/|$)/i,
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)(tests|__tests__)(\/|$)/i,
  /\.(test|spec)\.[^/]+$/i,
  /\.(cjs|mjs|d\.ts|md|xlsx|pdf|pem|key)$/i,
  /(^|\/)(deploy\.sh|deploy\.config(\.[^/]+)?|package\.json|package-lock\.json|tsconfig[^/]*\.json|\.clasp[^/]*\.json|\.clasprc\.json|credentials[^/]*\.json|\.env(\.[^/]+)?|\.DS_Store|Thumbs\.db)$/i,
  /\.config\.[^/]+$/i,
  /(^|\/)EPI-.*YEAR\.json$/i,
];

function getPnpmCommand(platform = process.platform) {
  return platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
}

function getNpxCommand(platform = process.platform) {
  return platform === 'win32' ? 'npx.cmd' : 'npx';
}

export function formatUsage() {
  return [
    'Usage: ./backend/deploy.sh [--dry-run] [-d|--description|--message <msg>] [message]',
    '',
    'Fail-closed GAS deployment guards (zero bypass flags):',
    '  1. Valid untracked backend/deploy.config.sh & DEPLOYMENT_ID',
    '  2. Clean Git working tree',
    '  3. Valid GAS upload manifest (.clasp.json rootDir=src, appsscript.json, .claspignore, runtime files only)',
    '  4. Verified Last Deployed Baseline (LAST_DEPLOYED_COMMIT or git tag gas-deployed)',
    '  5. Non-bypassable Governance-only refusal (requires backend/src runtime changes since baseline)',
    '  6. Offline Verification Gate (pnpm verify)',
    '',
    'Options:',
    '  --dry-run                  Evaluate all guards honestly without invoking clasp push/deploy',
    '  -d, --description, --message <msg>  Deployment description (default: "Update")',
    '  -h, --help                 Show this help message',
  ].join('\n');
}

export function parseDeployArgs(argv = []) {
  let dryRun = false;
  let help = false;
  let message = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }

    if (arg === '-h' || arg === '--help') {
      help = true;
      continue;
    }

    if (arg === '-d' || arg === '--description' || arg === '--message') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-') || next.trim().length === 0) {
        throw new Error(`Option ${arg} requires a non-empty deployment description.`);
      }
      if (message !== null) {
        throw new Error('Deployment description was provided more than once.');
      }
      message = next;
      i += 1;
      continue;
    }

    if (arg.startsWith('--description=') || arg.startsWith('--message=')) {
      const value = arg.slice(arg.indexOf('=') + 1);
      if (value.trim().length === 0 || value.trim().startsWith('-')) {
        throw new Error(
          `Option ${arg.slice(0, arg.indexOf('='))} requires a non-empty deployment description that does not start with "-".`,
        );
      }
      if (message !== null) {
        throw new Error('Deployment description was provided more than once.');
      }
      message = value;
      continue;
    }

    if (arg.startsWith('-')) {
      throw new Error(
        `Unknown or unsupported option "${arg}". Bypass flags are strictly prohibited by the fail-closed GAS deployment policy.`,
      );
    }

    if (message !== null) {
      throw new Error(`Unexpected extra positional argument "${arg}".`);
    }
    if (arg.trim().length === 0) {
      throw new Error('Deployment description cannot be empty.');
    }
    message = arg;
  }

  return {
    dryRun,
    help,
    message: message ?? 'Update',
  };
}

function parseShellAssignmentValue(rawValue, key, lineNumber) {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return '';
  }

  if (trimmed.startsWith('"')) {
    if (!trimmed.endsWith('"') || trimmed.length < 2) {
      throw new Error(`Malformed double-quoted value for ${key} on line ${lineNumber}.`);
    }
    const inner = trimmed.slice(1, -1);
    if (inner.includes('"') || /[$`\\]/.test(inner)) {
      throw new Error(
        `Unsafe shell expansion or escape syntax in ${key} on line ${lineNumber}. Use a literal value.`,
      );
    }
    return inner;
  }

  if (trimmed.startsWith("'")) {
    if (!trimmed.endsWith("'") || trimmed.length < 2) {
      throw new Error(`Malformed single-quoted value for ${key} on line ${lineNumber}.`);
    }
    const inner = trimmed.slice(1, -1);
    if (inner.includes("'")) {
      throw new Error(`Malformed single-quoted value for ${key} on line ${lineNumber}.`);
    }
    return inner;
  }

  const withoutComment = trimmed.replace(/\s+#.*$/, '');
  if (/[\s$`\\;|&><"']/.test(withoutComment)) {
    throw new Error(`Unsafe or malformed unquoted value for ${key} on line ${lineNumber}.`);
  }
  return withoutComment;
}

export function parseDeployConfigFile(configPath) {
  if (!existsSync(configPath)) {
    throw new Error(
      `Missing ${configPath}. Copy backend/deploy.config.example to backend/deploy.config.sh and set DEPLOYMENT_ID and LAST_DEPLOYED_COMMIT.`,
    );
  }

  const content = readFileSync(configPath, 'utf8');
  const lines = content.split(/\r?\n/);
  const values = {};

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const match = /^(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/.exec(trimmed);
    if (!match) {
      throw new Error(
        `Invalid syntax in ${configPath} on line ${index + 1}. Only KEY=VALUE assignments are allowed.`,
      );
    }

    const [, key, rawValue] = match;
    values[key] = parseShellAssignmentValue(rawValue, key, index + 1);
  }

  if (!values.DEPLOYMENT_ID) {
    throw new Error(`DEPLOYMENT_ID is not set in ${configPath}.`);
  }

  if (!DEPLOYMENT_ID_RE.test(values.DEPLOYMENT_ID)) {
    throw new Error(
      `DEPLOYMENT_ID in ${configPath} does not look like a GAS deployment ID (expected AKfyc...).`,
    );
  }

  return values;
}

function defaultRunGit(args, { cwd, env }) {
  const result = spawnSync('git', args, {
    cwd,
    env,
    encoding: 'utf8',
  });
  if (result.error) {
    throw new Error(`Failed to execute git ${args.join(' ')}: ${result.error.message}`);
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

export function assertCleanWorkingTree({
  repoRoot = REPO_ROOT,
  env = process.env,
  runGit = defaultRunGit,
}) {
  const inside = runGit(['rev-parse', '--is-inside-work-tree'], { cwd: repoRoot, env });
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') {
    throw new Error('Git repository check failed: not inside a valid Git working tree.');
  }

  const head = runGit(['rev-parse', '--verify', 'HEAD^{commit}'], { cwd: repoRoot, env });
  const headCommit = head.stdout.trim();
  if (head.status !== 0 || !FULL_SHA_RE.test(headCommit)) {
    throw new Error('Git HEAD check failed: could not resolve HEAD to a valid commit SHA.');
  }

  const status = runGit(['status', '--porcelain=v1', '--untracked-files=normal'], {
    cwd: repoRoot,
    env,
  });
  if (status.status !== 0) {
    throw new Error(
      `Git status check failed: ${status.stderr.trim() || `exit code ${status.status}`}`,
    );
  }

  const dirtyLines = status.stdout
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean);
  if (dirtyLines.length > 0) {
    throw new Error(
      `Git working tree is dirty (${dirtyLines.length} uncommitted or untracked entry/entries). Commit or clean changes before deploying:\n${dirtyLines
        .slice(0, 10)
        .map((line) => `  ${line}`)
        .join('\n')}`,
    );
  }

  return { headCommit };
}

export function assertClaspJson(backendDir) {
  const claspPath = path.join(backendDir, '.clasp.json');
  if (!existsSync(claspPath)) {
    throw new Error(`GAS upload manifest check failed: missing ${claspPath}.`);
  }

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(claspPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `GAS upload manifest check failed: invalid JSON in ${claspPath}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`GAS upload manifest check failed: ${claspPath} must contain a JSON object.`);
  }

  if (typeof parsed.scriptId !== 'string' || !SCRIPT_ID_RE.test(parsed.scriptId.trim())) {
    throw new Error(
      `GAS upload manifest check failed: invalid or missing scriptId in ${claspPath}.`,
    );
  }

  if (typeof parsed.rootDir !== 'string' || parsed.rootDir.trim().length === 0) {
    throw new Error(
      `GAS upload manifest check failed: rootDir must be set to "src" in ${claspPath}.`,
    );
  }

  const expectedSrcDir = path.resolve(backendDir, 'src');
  const resolvedRootDir = path.resolve(backendDir, parsed.rootDir.trim());
  if (resolvedRootDir !== expectedSrcDir) {
    throw new Error(
      `GAS upload manifest check failed: rootDir "${parsed.rootDir}" in ${claspPath} must resolve strictly to backend/src (runtime source only).`,
    );
  }

  return { rootDir: resolvedRootDir };
}

export function assertAppsscriptManifest(srcDir) {
  const manifestPath = path.join(srcDir, 'appsscript.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`GAS upload manifest check failed: missing ${manifestPath}.`);
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `GAS upload manifest check failed: invalid JSON in appsscript.json: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('GAS upload manifest check failed: appsscript.json must be a JSON object.');
  }

  if (typeof manifest.timeZone !== 'string' || manifest.timeZone.trim().length === 0) {
    throw new Error(
      'GAS upload manifest check failed: appsscript.json must define a non-empty timeZone.',
    );
  }

  if (manifest.runtimeVersion !== 'V8') {
    throw new Error(
      `GAS upload manifest check failed: appsscript.json runtimeVersion must be "V8" (got ${JSON.stringify(manifest.runtimeVersion)}).`,
    );
  }

  if (
    typeof manifest.exceptionLogging !== 'string' ||
    !['STACKDRIVER', 'NONE'].includes(manifest.exceptionLogging)
  ) {
    throw new Error(
      'GAS upload manifest check failed: appsscript.json must define a valid exceptionLogging value.',
    );
  }

  if (
    !manifest.webapp ||
    typeof manifest.webapp !== 'object' ||
    typeof manifest.webapp.access !== 'string' ||
    manifest.webapp.access.trim().length === 0 ||
    typeof manifest.webapp.executeAs !== 'string' ||
    manifest.webapp.executeAs.trim().length === 0
  ) {
    throw new Error(
      'GAS upload manifest check failed: appsscript.json must define webapp.access and webapp.executeAs.',
    );
  }

  if (
    !Array.isArray(manifest.oauthScopes) ||
    manifest.oauthScopes.length === 0 ||
    !manifest.oauthScopes.every(
      (scope) => typeof scope === 'string' && scope.startsWith('https://'),
    )
  ) {
    throw new Error(
      'GAS upload manifest check failed: appsscript.json must define a non-empty oauthScopes array of https:// scopes.',
    );
  }

  return manifest;
}

export function assertClaspIgnoreFile(backendDir) {
  const ignorePath = path.join(backendDir, '.claspignore');
  if (!existsSync(ignorePath)) {
    throw new Error(`GAS upload manifest check failed: missing defensive ${ignorePath}.`);
  }

  const lines = readFileSync(ignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const patternSet = new Set(lines);
  const missing = REQUIRED_CLASPIGNORE_PATTERNS.filter((pattern) => !patternSet.has(pattern));
  if (missing.length > 0) {
    throw new Error(
      `GAS upload manifest check failed: backend/.claspignore is missing required defensive exclusions: ${missing.join(', ')}.`,
    );
  }

  const dangerousPatterns = [
    'src/',
    'src/**',
    '*.js',
    '**/*.js',
    'appsscript.json',
    '**/appsscript.json',
  ];
  const accidentallyIgnored = dangerousPatterns.filter((pattern) => patternSet.has(pattern));
  if (accidentallyIgnored.length > 0) {
    throw new Error(
      `GAS upload manifest check failed: backend/.claspignore must not ignore runtime source patterns: ${accidentallyIgnored.join(', ')}.`,
    );
  }

  return lines;
}

function isRuntimeSourceRelPath(relPosixPath) {
  if (relPosixPath === 'appsscript.json') {
    return true;
  }
  const segments = relPosixPath.split('/');
  if (segments.some((segment) => segment.startsWith('.'))) {
    return false;
  }
  if (FORBIDDEN_SRC_FILE_PATTERNS.some((pattern) => pattern.test(relPosixPath))) {
    return false;
  }
  return /\.(js|gs)$/i.test(relPosixPath);
}

export function scanEligibleRuntimeFiles(srcDir) {
  if (!existsSync(srcDir)) {
    throw new Error(
      `GAS upload manifest check failed: runtime directory ${srcDir} does not exist.`,
    );
  }

  const eligibleFiles = [];
  const forbiddenFiles = [];

  function walk(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPosix = path.relative(srcDir, fullPath).split(path.sep).join('/');

      if (entry.isSymbolicLink()) {
        throw new Error(
          `GAS upload manifest check failed: symlink "${relPosix}" is not allowed inside backend/src.`,
        );
      }

      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || /^(tests|__tests__|node_modules)$/i.test(entry.name)) {
          forbiddenFiles.push(`${relPosix}/`);
          continue;
        }
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) {
        forbiddenFiles.push(relPosix);
        continue;
      }

      if (!isRuntimeSourceRelPath(relPosix)) {
        forbiddenFiles.push(relPosix);
        continue;
      }

      eligibleFiles.push(relPosix);
    }
  }

  walk(srcDir);

  if (forbiddenFiles.length > 0) {
    forbiddenFiles.sort();
    throw new Error(
      `GAS upload manifest check failed: forbidden or non-runtime file(s) eligible for upload inside backend/src: ${forbiddenFiles.join(', ')}.`,
    );
  }

  eligibleFiles.sort();

  if (!eligibleFiles.includes('appsscript.json')) {
    throw new Error(
      'GAS upload manifest check failed: appsscript.json is missing from backend/src.',
    );
  }

  const codeFiles = eligibleFiles.filter((file) => /\.(js|gs)$/i.test(file));
  if (codeFiles.length === 0) {
    throw new Error(
      'GAS upload manifest check failed: no GAS runtime source files found in backend/src.',
    );
  }

  return eligibleFiles;
}

export function assertGasUploadManifest({
  repoRoot = REPO_ROOT,
  headCommit,
  env = process.env,
  runGit = defaultRunGit,
}) {
  const backendDir = path.join(repoRoot, 'backend');
  const { rootDir } = assertClaspJson(backendDir);
  assertClaspIgnoreFile(backendDir);
  assertAppsscriptManifest(rootDir);
  const eligibleFiles = scanEligibleRuntimeFiles(rootDir);

  if (headCommit) {
    const tracked = runGit(['ls-tree', '-r', '--name-only', headCommit, '--', 'backend/src'], {
      cwd: repoRoot,
      env,
    });
    if (tracked.status !== 0) {
      throw new Error(
        `GAS upload manifest check failed: could not inspect tracked backend/src files at ${headCommit}.`,
      );
    }
    const trackedRelSet = new Set(
      tracked.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith('backend/src/'))
        .map((line) => line.slice('backend/src/'.length)),
    );
    const untrackedEligible = eligibleFiles.filter((file) => !trackedRelSet.has(file));
    if (untrackedEligible.length > 0) {
      throw new Error(
        `GAS upload manifest check failed: uncommitted/untracked file(s) eligible for upload inside backend/src: ${untrackedEligible.join(', ')}.`,
      );
    }
  }

  return { rootDir, eligibleFiles };
}

export function assertLastDeployedBaseline({
  repoRoot = REPO_ROOT,
  headCommit,
  config = {},
  env = process.env,
  runGit = defaultRunGit,
}) {
  const configCommitRaw =
    typeof config.LAST_DEPLOYED_COMMIT === 'string' ? config.LAST_DEPLOYED_COMMIT.trim() : '';

  if (configCommitRaw.length > 0 && !FULL_SHA_RE.test(configCommitRaw)) {
    throw new Error(
      `Last Deployed Baseline check failed: LAST_DEPLOYED_COMMIT (${JSON.stringify(configCommitRaw)}) is malformed. Provide a full 40-character lowercase Git commit SHA.`,
    );
  }

  let tagCommit = '';
  const tagRef = `refs/tags/${GAS_DEPLOYED_TAG}`;
  const tagExists = runGit(['show-ref', '--verify', '--quiet', tagRef], { cwd: repoRoot, env });
  if (tagExists.status === 0) {
    const resolvedTag = runGit(['rev-parse', '--verify', `${tagRef}^{commit}`], {
      cwd: repoRoot,
      env,
    });
    tagCommit = resolvedTag.stdout.trim();
    if (resolvedTag.status !== 0 || !FULL_SHA_RE.test(tagCommit)) {
      throw new Error(
        `Last Deployed Baseline check failed: Git tag "${GAS_DEPLOYED_TAG}" does not resolve to a valid commit SHA.`,
      );
    }
  }

  if (!configCommitRaw && !tagCommit) {
    throw new Error(
      `Last Deployed Baseline check failed: baseline evidence is missing. Verify production GAS code against Git history and record LAST_DEPLOYED_COMMIT in backend/deploy.config.sh or create Git tag "${GAS_DEPLOYED_TAG}".`,
    );
  }

  if (configCommitRaw && tagCommit && configCommitRaw !== tagCommit) {
    throw new Error(
      `Last Deployed Baseline check failed: conflict between LAST_DEPLOYED_COMMIT (${configCommitRaw}) and Git tag "${GAS_DEPLOYED_TAG}" (${tagCommit}).`,
    );
  }

  const baselineCommit = configCommitRaw || tagCommit;
  const baselineSource =
    configCommitRaw && tagCommit
      ? `deploy.config.sh+git-tag:${GAS_DEPLOYED_TAG}`
      : configCommitRaw
        ? 'deploy.config.sh'
        : `git-tag:${GAS_DEPLOYED_TAG}`;

  const objectType = runGit(['cat-file', '-t', baselineCommit], { cwd: repoRoot, env });
  if (objectType.status !== 0 || objectType.stdout.trim() !== 'commit') {
    throw new Error(
      `Last Deployed Baseline check failed: commit ${baselineCommit} does not exist as a Git commit in this repository.`,
    );
  }

  const verifiedCommit = runGit(['rev-parse', '--verify', `${baselineCommit}^{commit}`], {
    cwd: repoRoot,
    env,
  });
  if (verifiedCommit.status !== 0 || verifiedCommit.stdout.trim() !== baselineCommit) {
    throw new Error(
      `Last Deployed Baseline check failed: commit ${baselineCommit} is unverifiable in Git.`,
    );
  }

  const ancestor = runGit(['merge-base', '--is-ancestor', baselineCommit, headCommit], {
    cwd: repoRoot,
    env,
  });
  if (ancestor.status !== 0) {
    throw new Error(
      `Last Deployed Baseline check failed: baseline commit ${baselineCommit} is not an ancestor of HEAD (${headCommit}).`,
    );
  }

  const baselineManifest = runGit(
    ['rev-parse', '--verify', `${baselineCommit}:backend/src/appsscript.json`],
    { cwd: repoRoot, env },
  );
  if (baselineManifest.status !== 0) {
    throw new Error(
      `Last Deployed Baseline check failed: baseline commit ${baselineCommit} does not contain backend/src/appsscript.json.`,
    );
  }

  const expectedTreeRaw =
    typeof config.LAST_DEPLOYED_BACKEND_TREE === 'string'
      ? config.LAST_DEPLOYED_BACKEND_TREE.trim()
      : '';
  if (expectedTreeRaw.length > 0) {
    if (!FULL_SHA_RE.test(expectedTreeRaw)) {
      throw new Error(
        'Last Deployed Baseline check failed: LAST_DEPLOYED_BACKEND_TREE must be a 40-character Git tree SHA.',
      );
    }
    const actualTree = runGit(['rev-parse', '--verify', `${baselineCommit}:backend/src`], {
      cwd: repoRoot,
      env,
    });
    if (actualTree.status !== 0 || actualTree.stdout.trim() !== expectedTreeRaw) {
      throw new Error(
        `Last Deployed Baseline check failed: LAST_DEPLOYED_BACKEND_TREE (${expectedTreeRaw}) does not match ${baselineCommit}:backend/src.`,
      );
    }
  }

  return { baselineCommit, baselineSource };
}

export function assertBackendRuntimeChanges({
  repoRoot = REPO_ROOT,
  baselineCommit,
  headCommit,
  env = process.env,
  runGit = defaultRunGit,
}) {
  const allDiff = runGit(['diff', '--name-only', baselineCommit, headCommit], {
    cwd: repoRoot,
    env,
  });
  if (allDiff.status !== 0) {
    throw new Error(
      `Governance-only guard failed: could not compute Git diff between ${baselineCommit} and ${headCommit}.`,
    );
  }

  const allChangedFiles = allDiff.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const backendDiff = runGit(
    ['diff', '--name-only', baselineCommit, headCommit, '--', 'backend/src'],
    { cwd: repoRoot, env },
  );
  if (backendDiff.status !== 0) {
    throw new Error(
      `Governance-only guard failed: could not compute backend/src diff between ${baselineCommit} and ${headCommit}.`,
    );
  }

  const changedRuntimeFiles = backendDiff.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((filePath) => {
      if (!filePath.startsWith('backend/src/')) {
        return false;
      }
      return isRuntimeSourceRelPath(filePath.slice('backend/src/'.length));
    });

  if (changedRuntimeFiles.length === 0) {
    const sample =
      allChangedFiles.length > 0
        ? ` Non-runtime changes detected (${allChangedFiles.length}): ${allChangedFiles.slice(0, 8).join(', ')}.`
        : ' HEAD matches the last deployed baseline with zero net changes.';
    throw new Error(
      `Governance-only deployment refused: no backend runtime changes under backend/src/ since last deployed baseline ${baselineCommit}.${sample} There is no bypass flag for this guard.`,
    );
  }

  return { changedRuntimeFiles, allChangedFiles };
}

function defaultRunVerify({ cwd, env }) {
  if (env.EPI_VERIFY_ACTIVE === '1') {
    throw new Error(
      'Circular execution detected: default Verification Gate (pnpm verify) cannot run recursively while EPI_VERIFY_ACTIVE=1.',
    );
  }

  const pnpmCommand = getPnpmCommand();
  const result = spawnSync(pnpmCommand, ['verify'], {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw new Error(
      `Verification Gate failed to launch (${pnpmCommand} verify): ${result.error.message}`,
    );
  }
  return { status: result.status ?? 1, signal: result.signal ?? null };
}

function defaultRunClasp(claspArgs, { cwd, env }) {
  const npxCommand = getNpxCommand();
  const result = spawnSync(npxCommand, ['@google/clasp', ...claspArgs], {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw new Error(
      `Failed to launch ${npxCommand} @google/clasp ${claspArgs[0]}: ${result.error.message}`,
    );
  }
  return { status: result.status ?? 1, signal: result.signal ?? null };
}

export function assertVerificationGate({ repoRoot = REPO_ROOT, env = process.env, runVerify }) {
  const runner = runVerify ?? defaultRunVerify;
  const result = runner({ cwd: repoRoot, env });
  if (!result || result.status !== 0) {
    const detail = result?.signal
      ? `signal ${result.signal}`
      : `exit code ${result?.status ?? 'unknown'}`;
    throw new Error(`Verification Gate failed (${detail}). Deployment aborted.`);
  }
}

export function runGasDeploy({
  argv = [],
  repoRoot = REPO_ROOT,
  env = process.env,
  runGit = defaultRunGit,
  runVerify,
  runClasp = defaultRunClasp,
  log = console.log,
} = {}) {
  const parsed = parseDeployArgs(argv);
  if (parsed.help) {
    log(formatUsage());
    return { dryRun: false, help: true, deployed: false };
  }

  const backendDir = path.join(repoRoot, 'backend');
  const configPath = path.join(backendDir, 'deploy.config.sh');

  log('[gas-deploy] 1/6 Validating backend/deploy.config.sh and DEPLOYMENT_ID...');
  const config = parseDeployConfigFile(configPath);
  const deploymentId = config.DEPLOYMENT_ID;

  log('[gas-deploy] 2/6 Checking Git working tree is clean...');
  const { headCommit } = assertCleanWorkingTree({ repoRoot, env, runGit });

  log(
    '[gas-deploy] 3/6 Validating GAS upload manifest, rootDir, .claspignore, and backend/src files...',
  );
  const { eligibleFiles } = assertGasUploadManifest({ repoRoot, headCommit, env, runGit });

  log('[gas-deploy] 4/6 Verifying Last Deployed Baseline against Git history...');
  const { baselineCommit, baselineSource } = assertLastDeployedBaseline({
    repoRoot,
    headCommit,
    config,
    env,
    runGit,
  });

  log(
    '[gas-deploy] 5/6 Checking for backend/src runtime changes (non-bypassable Governance-only guard)...',
  );
  const { changedRuntimeFiles } = assertBackendRuntimeChanges({
    repoRoot,
    baselineCommit,
    headCommit,
    env,
    runGit,
  });

  log('[gas-deploy] 6/6 Running offline Verification Gate (pnpm verify)...');
  assertVerificationGate({ repoRoot, env, runVerify });

  if (parsed.dryRun) {
    log(
      `[gas-deploy] DRY RUN PASSED: all 6 checks succeeded (${changedRuntimeFiles.length} backend runtime file(s) changed since ${baselineCommit.slice(0, 12)}; ${eligibleFiles.length} file(s) eligible in backend/src).`,
    );
    log('[gas-deploy] DRY RUN: skipped remote-mutating commands (clasp push, clasp deploy).');
    return {
      dryRun: true,
      help: false,
      deployed: false,
      headCommit,
      baselineCommit,
      baselineSource,
      changedRuntimeFiles,
      eligibleFiles,
      message: parsed.message,
    };
  }

  log('[gas-deploy] Pushing backend/src via clasp push -f...');
  const pushResult = runClasp(['push', '-f'], { cwd: backendDir, env });
  if (!pushResult || pushResult.status !== 0) {
    throw new Error(
      `clasp push failed (exit code ${pushResult?.status ?? 'unknown'}). Aborting before clasp deploy.`,
    );
  }

  log('[gas-deploy] Deploying to existing DEPLOYMENT_ID via clasp deploy...');
  const deployResult = runClasp(['deploy', '-i', deploymentId, '-d', parsed.message], {
    cwd: backendDir,
    env,
  });
  if (!deployResult || deployResult.status !== 0) {
    throw new Error(`clasp deploy failed (exit code ${deployResult?.status ?? 'unknown'}).`);
  }

  log(`[gas-deploy] Deployment complete for commit ${headCommit}.`);
  log(
    `[gas-deploy] Next step: record new baseline with LAST_DEPLOYED_COMMIT="${headCommit}" in backend/deploy.config.sh (or: git tag -f ${GAS_DEPLOYED_TAG} ${headCommit}).`,
  );

  return {
    dryRun: false,
    help: false,
    deployed: true,
    headCommit,
    baselineCommit,
    baselineSource,
    changedRuntimeFiles,
    eligibleFiles,
    message: parsed.message,
  };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  try {
    runGasDeploy({ argv: process.argv.slice(2) });
  } catch (error) {
    console.error(`[gas-deploy] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
