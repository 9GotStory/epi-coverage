import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertAppsscriptManifest,
  assertClaspIgnoreFile,
  assertGasUploadManifest,
  parseDeployArgs,
  parseDeployConfigFile,
  runGasDeploy,
  scanEligibleRuntimeFiles,
} from './gas-deploy-guards.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REAL_REPO_ROOT = path.resolve(__dirname, '..');

const SYNTHETIC_DEPLOYMENT_ID = 'AKfycSyntheticTestDeployId000001';
const SYNTHETIC_SCRIPT_ID = 'SyntheticTestScriptId00000001';

const VALID_APPSSCRIPT_JSON = `${JSON.stringify(
  {
    timeZone: 'Asia/Bangkok',
    dependencies: {},
    exceptionLogging: 'STACKDRIVER',
    runtimeVersion: 'V8',
    webapp: {
      access: 'ANYONE_ANONYMOUS',
      executeAs: 'USER_DEPLOYING',
    },
    oauthScopes: [
      'https://www.googleapis.com/auth/script.external_request',
      'https://www.googleapis.com/auth/spreadsheets',
    ],
  },
  null,
  2,
)}\n`;

const ISOLATED_TEST_ENV = {
  PATH: process.env.PATH || '/usr/bin:/bin',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...ISOLATED_TEST_ENV,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test Committer',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  }).trim();
}

function createTempGasRepo(t, { includeRuntimeChange = true, useTagBaseline = false } = {}) {
  const repoDir = mkdtempSync(path.join(os.tmpdir(), 'epi-gas-deploy-test-'));
  t.after(() => {
    rmSync(repoDir, { recursive: true, force: true });
  });

  git(repoDir, ['init', '-b', 'main']);

  mkdirSync(path.join(repoDir, 'backend', 'src'), { recursive: true });
  mkdirSync(path.join(repoDir, 'backend', 'tests'), { recursive: true });
  mkdirSync(path.join(repoDir, 'src', 'client'), { recursive: true });
  mkdirSync(path.join(repoDir, 'scripts'), { recursive: true });

  writeFileSync(
    path.join(repoDir, '.gitignore'),
    'backend/deploy.config.sh\nbackend/.clasp.json\n.impeccable/\n',
  );
  writeFileSync(path.join(repoDir, 'AGENTS.md'), '# Rules\n');
  writeFileSync(path.join(repoDir, 'src', 'client', 'App.tsx'), 'export const App = () => null;\n');
  writeFileSync(path.join(repoDir, 'backend', 'src', 'appsscript.json'), VALID_APPSSCRIPT_JSON);
  writeFileSync(
    path.join(repoDir, 'backend', 'src', 'Router.js'),
    'function doPost() { return "v1"; }\n',
  );
  writeFileSync(path.join(repoDir, 'backend', 'tests', 'router.test.cjs'), '// synthetic test\n');

  // Copy real repo's defensive .claspignore, deploy.sh, and guard script
  copyFileSync(
    path.join(REAL_REPO_ROOT, 'backend', '.claspignore'),
    path.join(repoDir, 'backend', '.claspignore'),
  );
  copyFileSync(
    path.join(REAL_REPO_ROOT, 'backend', 'deploy.sh'),
    path.join(repoDir, 'backend', 'deploy.sh'),
  );
  chmodSync(path.join(repoDir, 'backend', 'deploy.sh'), 0o755);
  copyFileSync(
    path.join(REAL_REPO_ROOT, 'scripts', 'gas-deploy-guards.mjs'),
    path.join(repoDir, 'scripts', 'gas-deploy-guards.mjs'),
  );

  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'chore: initial baseline']);
  const baselineCommit = git(repoDir, ['rev-parse', 'HEAD']);

  if (includeRuntimeChange) {
    writeFileSync(
      path.join(repoDir, 'backend', 'src', 'Router.js'),
      'function doPost() { return "v2"; }\n',
    );
    git(repoDir, ['add', 'backend/src/Router.js']);
    git(repoDir, ['commit', '-m', 'feat(backend): update router']);
  }

  const headCommit = git(repoDir, ['rev-parse', 'HEAD']);

  // Untracked local clasp & deploy config files (gitignored)
  writeFileSync(
    path.join(repoDir, 'backend', '.clasp.json'),
    `${JSON.stringify({ scriptId: SYNTHETIC_SCRIPT_ID, rootDir: 'src' }, null, 2)}\n`,
  );

  if (useTagBaseline) {
    git(repoDir, ['tag', 'gas-deployed', baselineCommit]);
    writeFileSync(
      path.join(repoDir, 'backend', 'deploy.config.sh'),
      `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\n`,
    );
  } else {
    writeFileSync(
      path.join(repoDir, 'backend', 'deploy.config.sh'),
      `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${baselineCommit}"\n`,
    );
  }

  return { repoDir, baselineCommit, headCommit };
}

function createMockBinDir(
  t,
  { verifyExitCode = 0, claspPushExitCode = 0, claspDeployExitCode = 0 } = {},
) {
  const binDir = mkdtempSync(path.join(os.tmpdir(), 'epi-gas-mock-bin-'));
  const logFile = path.join(binDir, 'invocations.log');
  writeFileSync(logFile, '');
  t.after(() => {
    rmSync(binDir, { recursive: true, force: true });
  });

  const pnpmShim = path.join(binDir, 'pnpm');
  writeFileSync(
    pnpmShim,
    `#!/bin/sh
echo "pnpm $*" >> "${logFile}"
exit ${verifyExitCode}
`,
  );
  chmodSync(pnpmShim, 0o755);

  const npxShim = path.join(binDir, 'npx');
  writeFileSync(
    npxShim,
    `#!/bin/sh
echo "npx $*" >> "${logFile}"
for arg in "$@"; do
  if [ "$arg" = "push" ]; then
    exit ${claspPushExitCode}
  fi
  if [ "$arg" = "deploy" ]; then
    exit ${claspDeployExitCode}
  fi
done
exit 0
`,
  );
  chmodSync(npxShim, 0o755);

  return {
    binDir,
    readLog: () =>
      readFileSync(logFile, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
  };
}

test('parseDeployArgs accepts dry-run, message flags, positional message, and help', () => {
  assert.deepEqual(parseDeployArgs([]), {
    dryRun: false,
    help: false,
    message: 'Update',
  });
  assert.deepEqual(parseDeployArgs(['--dry-run']), {
    dryRun: true,
    help: false,
    message: 'Update',
  });
  assert.deepEqual(parseDeployArgs(['--dry-run', '-d', 'Release 2026-12']), {
    dryRun: true,
    help: false,
    message: 'Release 2026-12',
  });
  assert.deepEqual(parseDeployArgs(['--message=Hotfix']), {
    dryRun: false,
    help: false,
    message: 'Hotfix',
  });
  assert.deepEqual(parseDeployArgs(['Deploy vaccine fix']), {
    dryRun: false,
    help: false,
    message: 'Deploy vaccine fix',
  });
  assert.deepEqual(parseDeployArgs(['--help']), {
    dryRun: false,
    help: true,
    message: 'Update',
  });
});

test('parseDeployArgs rejects every unknown or bypass flag fail-closed', () => {
  const forbiddenFlags = [
    '--force',
    '-f',
    '--allow-governance-only',
    '--skip-governance-guard',
    '--bypass-governance',
    '--no-verify',
    '--skip-verify',
    '--skip-baseline',
    '--allow-dirty',
    '--bypass',
  ];

  for (const flag of forbiddenFlags) {
    assert.throws(
      () => parseDeployArgs([flag]),
      /Unknown|unsupported|bypass/i,
      `Expected flag ${flag} to be rejected fail-closed`,
    );
  }

  assert.throws(() => parseDeployArgs(['--message=-i']), /does not start with "-"/i);
  assert.throws(() => parseDeployArgs(['--description=-d']), /does not start with "-"/i);
});

test('parseDeployConfigFile validates DEPLOYMENT_ID and rejects unsafe/placeholder configs', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'epi-deploy-cfg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.throws(() => parseDeployConfigFile(path.join(dir, 'missing.sh')), /Missing/);

  const placeholderPath = path.join(dir, 'placeholder.sh');
  writeFileSync(placeholderPath, 'DEPLOYMENT_ID="<production-deployment-id>"\n');
  assert.throws(() => parseDeployConfigFile(placeholderPath), /DEPLOYMENT_ID/);

  const injectionPath = path.join(dir, 'injection.sh');
  writeFileSync(injectionPath, 'DEPLOYMENT_ID="$(whoami)"\n');
  assert.throws(() => parseDeployConfigFile(injectionPath), /unsafe|invalid|DEPLOYMENT_ID/i);

  const validPath = path.join(dir, 'valid.sh');
  const sha = 'a'.repeat(40);
  writeFileSync(
    validPath,
    `# comment\nexport DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT='${sha}'\n`,
  );
  const parsed = parseDeployConfigFile(validPath);
  assert.equal(parsed.DEPLOYMENT_ID, SYNTHETIC_DEPLOYMENT_ID);
  assert.equal(parsed.LAST_DEPLOYED_COMMIT, sha);
});

test('happy path: passes all 5 guards and executes mock clasp push then clasp deploy -i <DEPLOYMENT_ID>', (t) => {
  const { repoDir, baselineCommit, headCommit } = createTempGasRepo(t);
  const verifyCalls = [];
  const claspCalls = [];

  const result = runGasDeploy({
    argv: ['Release 1.2'],
    repoRoot: repoDir,
    env: ISOLATED_TEST_ENV,
    log: () => {},
    runVerify: (opts) => {
      verifyCalls.push(opts.cwd);
      return { status: 0 };
    },
    runClasp: (args, opts) => {
      claspCalls.push({ args, cwd: opts.cwd });
      return { status: 0 };
    },
  });

  assert.equal(result.deployed, true);
  assert.equal(result.dryRun, false);
  assert.equal(result.baselineCommit, baselineCommit);
  assert.equal(result.headCommit, headCommit);
  assert.deepEqual(result.changedRuntimeFiles, ['backend/src/Router.js']);
  assert.equal(verifyCalls.length, 1);
  assert.deepEqual(claspCalls, [
    { args: ['push', '-f'], cwd: path.join(repoDir, 'backend') },
    {
      args: ['deploy', '-i', SYNTHETIC_DEPLOYMENT_ID, '-d', 'Release 1.2'],
      cwd: path.join(repoDir, 'backend'),
    },
  ]);
});

test('happy path accepts gas-deployed git tag as verified baseline evidence', (t) => {
  const { repoDir, baselineCommit } = createTempGasRepo(t, { useTagBaseline: true });
  const claspCalls = [];

  const result = runGasDeploy({
    argv: ['Tag baseline release'],
    repoRoot: repoDir,
    env: ISOLATED_TEST_ENV,
    log: () => {},
    runVerify: () => ({ status: 0 }),
    runClasp: (args) => {
      claspCalls.push(args);
      return { status: 0 };
    },
  });

  assert.equal(result.deployed, true);
  assert.equal(result.baselineCommit, baselineCommit);
  assert.equal(result.baselineSource, 'git-tag:gas-deployed');
  assert.equal(claspCalls.length, 2);

  // Matching LAST_DEPLOYED_COMMIT + gas-deployed tag also passes
  writeFileSync(
    path.join(repoDir, 'backend', 'deploy.config.sh'),
    `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${baselineCommit}"\n`,
  );
  const bothResult = runGasDeploy({
    argv: ['--dry-run'],
    repoRoot: repoDir,
    env: ISOLATED_TEST_ENV,
    log: () => {},
    runVerify: () => ({ status: 0 }),
    runClasp: () => {
      throw new Error('clasp must not run in dry-run');
    },
  });
  assert.equal(bothResult.baselineSource, 'deploy.config.sh+git-tag:gas-deployed');
});

test('--dry-run evaluates every guard honestly including verification gate and invokes zero remote-mutating clasp commands', (t) => {
  const { repoDir } = createTempGasRepo(t);
  let verifyCalls = 0;
  let claspCalls = 0;

  const result = runGasDeploy({
    argv: ['--dry-run', 'Dry run check'],
    repoRoot: repoDir,
    env: ISOLATED_TEST_ENV,
    log: () => {},
    runVerify: () => {
      verifyCalls += 1;
      return { status: 0 };
    },
    runClasp: () => {
      claspCalls += 1;
      return { status: 0 };
    },
  });

  assert.equal(result.dryRun, true);
  assert.equal(result.deployed, false);
  assert.equal(verifyCalls, 1);
  assert.equal(claspCalls, 0);
});

test('--dry-run still fails closed when Verification Gate fails', (t) => {
  const { repoDir } = createTempGasRepo(t);
  let claspCalls = 0;

  assert.throws(
    () =>
      runGasDeploy({
        argv: ['--dry-run'],
        repoRoot: repoDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 1 }),
        runClasp: () => {
          claspCalls += 1;
          return { status: 0 };
        },
      }),
    /Verification Gate/i,
  );

  assert.equal(claspCalls, 0);
});

test('Guard 1 (Dirty Working Tree): fails closed on modified tracked file or untracked file', (t) => {
  const { repoDir } = createTempGasRepo(t);
  let claspCalls = 0;

  writeFileSync(path.join(repoDir, 'AGENTS.md'), '# Dirty edit\n');
  assert.throws(
    () =>
      runGasDeploy({
        argv: [],
        repoRoot: repoDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 0 }),
        runClasp: () => {
          claspCalls += 1;
          return { status: 0 };
        },
      }),
    /working tree is dirty/i,
  );

  git(repoDir, ['checkout', '--', 'AGENTS.md']);
  writeFileSync(path.join(repoDir, 'untracked-note.txt'), 'temp\n');
  assert.throws(
    () =>
      runGasDeploy({
        argv: [],
        repoRoot: repoDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 0 }),
        runClasp: () => {
          claspCalls += 1;
          return { status: 0 };
        },
      }),
    /working tree is dirty/i,
  );

  assert.equal(claspCalls, 0);
});

test('Guard 2 (GAS Upload Manifest): fails closed on bad rootDir, invalid appsscript.json, weak .claspignore, or forbidden files in src', (t) => {
  const { repoDir } = createTempGasRepo(t);

  // Missing .clasp.json
  const claspJsonPath = path.join(repoDir, 'backend', '.clasp.json');
  rmSync(claspJsonPath, { force: true });
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /missing.*\.clasp\.json/i);

  // Bad rootDir targeting backend root instead of src
  writeFileSync(claspJsonPath, JSON.stringify({ scriptId: SYNTHETIC_SCRIPT_ID, rootDir: '.' }));
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /rootDir/i);

  // Restore valid .clasp.json
  writeFileSync(claspJsonPath, JSON.stringify({ scriptId: SYNTHETIC_SCRIPT_ID, rootDir: 'src' }));

  // Missing and invalid appsscript.json
  const appsscriptPath = path.join(repoDir, 'backend', 'src', 'appsscript.json');
  rmSync(appsscriptPath, { force: true });
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /missing.*appsscript\.json/i);
  writeFileSync(appsscriptPath, JSON.stringify({ runtimeVersion: 'DEPRECATED_ES5' }));
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /appsscript\.json/i);
  writeFileSync(appsscriptPath, VALID_APPSSCRIPT_JSON);

  // Forbidden files inside backend/src (test, config, secret, .impeccable, markdown, symlink)
  const forbiddenCases = [
    ['backend/src/Router.test.js', 'test file'],
    ['backend/src/deploy.config.sh', 'deploy config'],
    ['backend/src/.env', 'secret env'],
    ['backend/src/.impeccable/state.json', 'impeccable artifact'],
    ['backend/src/README.md', 'markdown doc'],
  ];

  for (const [relPath, label] of forbiddenCases) {
    const absPath = path.join(repoDir, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, 'forbidden\n');
    assert.throws(
      () => assertGasUploadManifest({ repoRoot: repoDir }),
      /forbidden|not eligible|upload manifest/i,
      `Expected ${label} (${relPath}) to fail closed`,
    );
    rmSync(absPath, { force: true });
    if (relPath.includes('.impeccable')) {
      rmSync(path.join(repoDir, 'backend', 'src', '.impeccable'), { recursive: true, force: true });
    }
  }

  // Symlink inside backend/src
  const linkPath = path.join(repoDir, 'backend', 'src', 'linked.js');
  symlinkSync(path.join(repoDir, 'backend', 'src', 'Router.js'), linkPath);
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /symlink/i);
  rmSync(linkPath, { force: true });

  // Missing & weakened .claspignore
  const claspignorePath = path.join(repoDir, 'backend', '.claspignore');
  const origClaspignore = readFileSync(claspignorePath, 'utf8');
  rmSync(claspignorePath, { force: true });
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /missing.*\.claspignore/i);
  writeFileSync(claspignorePath, 'node_modules/\n');
  assert.throws(() => assertGasUploadManifest({ repoRoot: repoDir }), /\.claspignore/i);
  writeFileSync(claspignorePath, origClaspignore);

  // Uncommitted locally git-excluded .js file inside backend/src fails closed against HEAD tree
  const headCommit = git(repoDir, ['rev-parse', 'HEAD']);
  writeFileSync(path.join(repoDir, '.git', 'info', 'exclude'), 'backend/src/LocalScratch.js\n');
  writeFileSync(path.join(repoDir, 'backend', 'src', 'LocalScratch.js'), 'function scratch() {}\n');
  assert.throws(
    () => assertGasUploadManifest({ repoRoot: repoDir, headCommit, env: ISOLATED_TEST_ENV }),
    /uncommitted\/untracked/i,
  );
  rmSync(path.join(repoDir, 'backend', 'src', 'LocalScratch.js'), { force: true });
  writeFileSync(path.join(repoDir, '.git', 'info', 'exclude'), '');

  // Valid manifest passes
  const manifest = assertGasUploadManifest({
    repoRoot: repoDir,
    headCommit,
    env: ISOLATED_TEST_ENV,
  });
  assert.deepEqual(manifest.eligibleFiles, ['Router.js', 'appsscript.json']);
});

test('Guard 3 (Last Deployed Baseline): fails closed when missing, malformed, unknown SHA, non-ancestor, or conflicting', (t) => {
  const { repoDir, baselineCommit, headCommit } = createTempGasRepo(t);
  const configPath = path.join(repoDir, 'backend', 'deploy.config.sh');
  const run = () =>
    runGasDeploy({
      argv: [],
      repoRoot: repoDir,
      env: ISOLATED_TEST_ENV,
      log: () => {},
      runVerify: () => ({ status: 0 }),
      runClasp: () => {
        throw new Error('clasp must never run when baseline guard fails');
      },
    });

  // 1. Missing baseline completely
  writeFileSync(configPath, `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\n`);
  assert.throws(run, /Last Deployed Baseline.*missing/i);

  // 2. Malformed / placeholder baseline
  for (const badBaseline of [
    '<40-char-git-commit-sha>',
    baselineCommit.slice(0, 10),
    'HEAD',
    'main',
  ]) {
    writeFileSync(
      configPath,
      `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${badBaseline}"\n`,
    );
    assert.throws(run, /40-character|malformed|Last Deployed Baseline/i);
  }

  // 3. Non-existent commit SHA
  writeFileSync(
    configPath,
    `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${'f'.repeat(40)}"\n`,
  );
  assert.throws(run, /does not exist|unverifiable|Last Deployed Baseline/i);

  // 4. Non-ancestor commit (diverged branch)
  git(repoDir, ['checkout', '-b', 'side-branch', baselineCommit]);
  writeFileSync(path.join(repoDir, 'backend', 'src', 'Side.js'), 'function side() {}\n');
  git(repoDir, ['add', 'backend/src/Side.js']);
  git(repoDir, ['commit', '-m', 'side commit']);
  const divergedSha = git(repoDir, ['rev-parse', 'HEAD']);
  git(repoDir, ['checkout', 'main']);

  writeFileSync(
    configPath,
    `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${divergedSha}"\n`,
  );
  assert.throws(run, /ancestor/i);

  // 5. Conflicting LAST_DEPLOYED_COMMIT and gas-deployed tag
  git(repoDir, ['tag', 'gas-deployed', headCommit]);
  writeFileSync(
    configPath,
    `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${baselineCommit}"\n`,
  );
  assert.throws(run, /conflict|mismatch/i);
  git(repoDir, ['tag', '-d', 'gas-deployed']);

  // 6. Mismatched LAST_DEPLOYED_BACKEND_TREE
  writeFileSync(
    configPath,
    `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${baselineCommit}"\nLAST_DEPLOYED_BACKEND_TREE="${'b'.repeat(40)}"\n`,
  );
  assert.throws(run, /LAST_DEPLOYED_BACKEND_TREE/i);
});

test('Guard 3 (Last Deployed Baseline): fails closed when baseline commit lacks backend/src/appsscript.json', (t) => {
  const { repoDir } = createTempGasRepo(t, { includeRuntimeChange: false });
  // Create a root commit without backend/src/appsscript.json, then add backend/src in a child commit
  const freshDir = mkdtempSync(path.join(os.tmpdir(), 'epi-gas-nomanifest-'));
  t.after(() => rmSync(freshDir, { recursive: true, force: true }));

  git(freshDir, ['init', '-b', 'main']);
  writeFileSync(
    path.join(freshDir, '.gitignore'),
    'backend/deploy.config.sh\nbackend/.clasp.json\n',
  );
  writeFileSync(path.join(freshDir, 'README.md'), '# init\n');
  git(freshDir, ['add', '.']);
  git(freshDir, ['commit', '-m', 'init without backend']);
  const rootCommit = git(freshDir, ['rev-parse', 'HEAD']);

  mkdirSync(path.join(freshDir, 'backend', 'src'), { recursive: true });
  writeFileSync(path.join(freshDir, 'backend', 'src', 'appsscript.json'), VALID_APPSSCRIPT_JSON);
  writeFileSync(path.join(freshDir, 'backend', 'src', 'Router.js'), 'function doPost() {}\n');
  copyFileSync(
    path.join(repoDir, 'backend', '.claspignore'),
    path.join(freshDir, 'backend', '.claspignore'),
  );
  git(freshDir, ['add', '.']);
  git(freshDir, ['commit', '-m', 'add backend']);

  writeFileSync(
    path.join(freshDir, 'backend', '.clasp.json'),
    JSON.stringify({ scriptId: SYNTHETIC_SCRIPT_ID, rootDir: 'src' }),
  );
  writeFileSync(
    path.join(freshDir, 'backend', 'deploy.config.sh'),
    `DEPLOYMENT_ID="${SYNTHETIC_DEPLOYMENT_ID}"\nLAST_DEPLOYED_COMMIT="${rootCommit}"\n`,
  );

  assert.throws(
    () =>
      runGasDeploy({
        argv: ['--dry-run'],
        repoRoot: freshDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 0 }),
        runClasp: () => {
          throw new Error('clasp must never run');
        },
      }),
    /appsscript\.json/i,
  );
});

test('Guard 4 (Governance-Only Refusal): fails closed when no backend runtime files changed since baseline', (t) => {
  const { repoDir, baselineCommit } = createTempGasRepo(t, { includeRuntimeChange: false });
  const run = () =>
    runGasDeploy({
      argv: [],
      repoRoot: repoDir,
      env: ISOLATED_TEST_ENV,
      log: () => {},
      runVerify: () => {
        throw new Error('verify should not run after governance-only refusal');
      },
      runClasp: () => {
        throw new Error('clasp must never run for governance-only changes');
      },
    });

  // 1. HEAD === baseline (zero changes at all)
  assert.throws(run, /Governance-only|no backend runtime changes/i);

  // 2. Governance/docs-only commit (AGENTS.md)
  writeFileSync(path.join(repoDir, 'AGENTS.md'), '# Updated Governance Rules\n');
  git(repoDir, ['add', 'AGENTS.md']);
  git(repoDir, ['commit', '-m', 'docs: update AGENTS.md']);
  assert.throws(run, /Governance-only|no backend runtime changes/i);

  // 3. Frontend-only & backend-test-only commit (still zero backend/src runtime changes)
  writeFileSync(path.join(repoDir, 'src', 'client', 'App.tsx'), 'export const App = () => "v2";\n');
  writeFileSync(path.join(repoDir, 'backend', 'tests', 'router.test.cjs'), '// updated test\n');
  git(repoDir, ['add', 'src/client/App.tsx', 'backend/tests/router.test.cjs']);
  git(repoDir, ['commit', '-m', 'chore: frontend and backend test only']);
  assert.throws(run, /Governance-only|no backend runtime changes/i);

  // 4. Runtime change added and then reverted (net diff under backend/src is empty)
  writeFileSync(
    path.join(repoDir, 'backend', 'src', 'Router.js'),
    'function doPost() { return "temp"; }\n',
  );
  git(repoDir, ['add', 'backend/src/Router.js']);
  git(repoDir, ['commit', '-m', 'temp runtime edit']);
  git(repoDir, ['checkout', baselineCommit, '--', 'backend/src/Router.js']);
  git(repoDir, ['commit', '-m', 'revert runtime edit']);
  assert.throws(run, /Governance-only|no backend runtime changes/i);
});

test('Guard 5 (Verification Gate & Non-Circular Execution): fails closed on verify failure and detects recursive pnpm verify', (t) => {
  const { repoDir } = createTempGasRepo(t);
  let claspCalls = 0;

  // Failing verification gate stops deploy
  assert.throws(
    () =>
      runGasDeploy({
        argv: [],
        repoRoot: repoDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 1 }),
        runClasp: () => {
          claspCalls += 1;
          return { status: 0 };
        },
      }),
    /Verification Gate/i,
  );
  assert.equal(claspCalls, 0);

  // Default verification runner refuses circular execution when EPI_VERIFY_ACTIVE=1
  assert.throws(
    () =>
      runGasDeploy({
        argv: ['--dry-run'],
        repoRoot: repoDir,
        env: { ...ISOLATED_TEST_ENV, EPI_VERIFY_ACTIVE: '1' },
        log: () => {},
        runClasp: () => {
          claspCalls += 1;
          return { status: 0 };
        },
      }),
    /Circular execution/i,
  );
  assert.equal(claspCalls, 0);
});

test('clasp push and clasp deploy failures fail closed', (t) => {
  const { repoDir } = createTempGasRepo(t);
  const claspCalls = [];

  assert.throws(
    () =>
      runGasDeploy({
        argv: ['Release fail push'],
        repoRoot: repoDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 0 }),
        runClasp: (args) => {
          claspCalls.push(args);
          return { status: args[0] === 'push' ? 1 : 0 };
        },
      }),
    /clasp push/i,
  );

  assert.deepEqual(claspCalls, [['push', '-f']]);

  assert.throws(
    () =>
      runGasDeploy({
        argv: ['Release fail deploy'],
        repoRoot: repoDir,
        env: ISOLATED_TEST_ENV,
        log: () => {},
        runVerify: () => ({ status: 0 }),
        runClasp: (args) => ({ status: args[0] === 'deploy' ? 1 : 0 }),
      }),
    /clasp deploy/i,
  );
});

test('subprocess: real backend/deploy.sh enforces guards with Mock Commands only (dry-run, happy path, governance-only, bypass flag)', (t) => {
  const { repoDir } = createTempGasRepo(t);
  const { binDir, readLog } = createMockBinDir(t);
  const testEnv = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`,
    EPI_VERIFY_ACTIVE: '',
  };

  // 1. --dry-run runs mock pnpm verify and ZERO clasp commands
  const dryRun = spawnSync(
    'bash',
    [path.join(repoDir, 'backend', 'deploy.sh'), '--dry-run', 'Dry test'],
    {
      cwd: repoDir,
      env: testEnv,
      encoding: 'utf8',
    },
  );
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.deepEqual(readLog(), ['pnpm verify']);

  // 2. Real deploy flow invokes mock verify, clasp push -f, clasp deploy -i <ID> -d <MESSAGE>
  const { binDir: binDir2, readLog: readLog2 } = createMockBinDir(t);
  const deployRun = spawnSync('bash', [path.join(repoDir, 'backend', 'deploy.sh'), 'Release v2'], {
    cwd: repoDir,
    env: { ...testEnv, PATH: `${binDir2}${path.delimiter}${process.env.PATH || ''}` },
    encoding: 'utf8',
  });
  assert.equal(deployRun.status, 0, deployRun.stderr);
  assert.deepEqual(readLog2(), [
    'pnpm verify',
    'npx @google/clasp push -f',
    `npx @google/clasp deploy -i ${SYNTHETIC_DEPLOYMENT_ID} -d Release v2`,
  ]);

  // 3. Governance-only repo fails closed with zero verify / zero clasp calls
  const { repoDir: govRepo } = createTempGasRepo(t, { includeRuntimeChange: false });
  writeFileSync(path.join(govRepo, 'AGENTS.md'), '# Gov only\n');
  git(govRepo, ['add', 'AGENTS.md']);
  git(govRepo, ['commit', '-m', 'docs: governance only']);

  const { binDir: binDir3, readLog: readLog3 } = createMockBinDir(t);
  const govRun = spawnSync('bash', [path.join(govRepo, 'backend', 'deploy.sh'), '--dry-run'], {
    cwd: govRepo,
    env: { ...testEnv, PATH: `${binDir3}${path.delimiter}${process.env.PATH || ''}` },
    encoding: 'utf8',
  });
  assert.notEqual(govRun.status, 0);
  assert.match(govRun.stderr, /Governance-only|no backend runtime changes/i);
  assert.deepEqual(readLog3(), []);

  // 4. Bypass flag attempt fails closed with zero commands executed
  const bypassRun = spawnSync('bash', [path.join(govRepo, 'backend', 'deploy.sh'), '--force'], {
    cwd: govRepo,
    env: { ...testEnv, PATH: `${binDir3}${path.delimiter}${process.env.PATH || ''}` },
    encoding: 'utf8',
  });
  assert.notEqual(bypassRun.status, 0);
  assert.deepEqual(readLog3(), []);
});

test('repository backend/.claspignore, backend/src/appsscript.json, and backend/src runtime files satisfy upload manifest guards', () => {
  const backendDir = path.join(REAL_REPO_ROOT, 'backend');
  const srcDir = path.join(backendDir, 'src');

  assertClaspIgnoreFile(backendDir);
  assertAppsscriptManifest(srcDir);
  const eligibleFiles = scanEligibleRuntimeFiles(srcDir);
  assert.ok(eligibleFiles.includes('appsscript.json'));
  assert.ok(eligibleFiles.some((file) => file.endsWith('.js')));
});
