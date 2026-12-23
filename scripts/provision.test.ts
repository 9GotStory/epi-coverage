// @vitest-environment node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const WIZARD = path.join(import.meta.dirname, 'provision.sh');

// Synthetic values. None of them belongs to a real account.
const ACCOUNT_ID = 'synthetic-account-id';
const DATABASE_ID = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'synthetic-deploy-token';
const WORKER_SECRET = 'synthetic-worker-secret';

// Stands in for `cf`, `gh` and the browser. It records every command line and every value it reads
// from standard input, and keeps "remote" state as files.
const FAKE = `#!/usr/bin/env bash
tool=$(basename "$0")
printf '%s %s\\n' "$tool" "$*" >> "$FAKE_STATE/calls"
received() { printf '%s <- %s\\n' "$1" "$(cat)" >> "$FAKE_STATE/received"; }
case "$tool $*" in
  'cf auth whoami'*) echo '{"authenticated":true,"accounts":[{"id":"${ACCOUNT_ID}","name":"Synthetic"}]}' ;;
  'cf d1 list'*)
    if [[ -f "$FAKE_STATE/database" ]]; then
      printf '[{"uuid":"${DATABASE_ID}","name":"%s"}]' "$(cat "$FAKE_STATE/database")"
    else echo '[]'; fi ;;
  'cf d1 create'*) printf '%s' "$4" > "$FAKE_STATE/database" ;;
  'cf workers list'*)
    if [[ -f "$FAKE_STATE/worker" ]]; then
      printf '[{"name":"%s"}]' "$(cat "$FAKE_STATE/worker")"
    else echo '[]'; fi ;;
  'cf deploy'*)
    cp .cloudflare/output/v1/workers/default/worker.config.json "$FAKE_STATE/placeholder.json"
    jq -j .name "$FAKE_STATE/placeholder.json" > "$FAKE_STATE/worker" ;;
  # Without a token, cf uses the person's own sign-in, which can reach everything.
  'cf d1 get'*|'cf workers secrets list'*)
    [[ -z "$CLOUDFLARE_API_TOKEN" || "$CLOUDFLARE_API_TOKEN" == '${TOKEN}' ]] && echo '[]' ;;
  'cf workers secrets update'*) received "worker $6 $4" ;;
  'gh auth status'*) ;;
  'gh api user'*) echo 42 ;;
  'gh api --method PUT'*) received "$4" ;;
  'gh api --method POST'*) ;;
  'gh api repos/9GotStory/epi-coverage --jq'*) echo true ;;
  *'/deployment-branch-policies --jq'*) ;;
  'gh api repos/9GotStory/epi-coverage/environments/production --jq'*) echo "\${FAKE_REVIEWER_RULES:-1}" ;;
  'gh secret set'*) received "github $5 $3" ;;
  'gh variable get'*) exit 1 ;;
  'gh variable set'*|'gh workflow run'*) ;;
  'wslview '*) ;;
  *) echo "unexpected: $tool $*" >&2; exit 64 ;;
esac
`;

let state: string;

beforeEach(() => {
  state = fs.mkdtempSync(path.join(os.tmpdir(), 'epi-provision-test-'));
  for (const tool of ['cf', 'gh', 'wslview']) {
    fs.writeFileSync(path.join(state, tool), FAKE, { mode: 0o755 });
  }
});

afterEach(() => {
  fs.rmSync(state, { recursive: true, force: true });
});

function read(file: string) {
  const target = path.join(state, file);
  return fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
}

function provision(target: string, answers: string[], env: Record<string, string> = {}) {
  const result = spawnSync('bash', [WIZARD, target], {
    encoding: 'utf8',
    input: answers.map((answer) => `${answer}\n`).join(''),
    env: {
      PATH: `${state}:${process.env.PATH}`,
      HOME: state,
      TMPDIR: state,
      CF_BIN: path.join(state, 'cf'),
      FAKE_STATE: state,
      ...env,
    },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const FRESH_STAGING = [
  '', // ready to start
  '', // signed in
  'y', // create the database
  '', // database created
  'y', // create the Worker
  'https://epi-coverage-staging.synthetic.workers.dev',
  TOKEN,
  '', // GitHub Environment done
  'GOOGLE_CLIENT_SECRET',
  WORKER_SECRET,
  '', // no more Worker secrets
  'y', // enable deployments
  'y', // start the first staging deployment
];

// Each run starts dozens of processes, which is slow on a busy CI runner.
describe('provisioning wizard', { timeout: 30_000 }, () => {
  it('sets up staging on an empty account', () => {
    const { status, output } = provision('staging', FRESH_STAGING);

    expect(output).not.toContain('unexpected:');
    expect(status).toBe(0);
    expect(read('database')).toBe('epi-coverage-staging');
    expect(read('worker')).toBe('epi-coverage-staging');

    const received = read('received');
    expect(received).toContain(`github staging CLOUDFLARE_API_TOKEN <- ${TOKEN}\n`);
    expect(received).toContain(`github staging CLOUDFLARE_ACCOUNT_ID <- ${ACCOUNT_ID}\n`);
    expect(received).toContain(`github staging STAGING_D1_DATABASE_ID <- ${DATABASE_ID}\n`);
    expect(received).toContain(
      `worker epi-coverage-staging GOOGLE_CLIENT_SECRET <- ${WORKER_SECRET}\n`,
    );
    expect(received).not.toContain('github staging GOOGLE_CLIENT_SECRET');

    const calls = read('calls');
    expect(calls).toMatch(
      /gh variable set APP_URL --env staging .*https:\/\/epi-coverage-staging\.synthetic\.workers\.dev/,
    );
    expect(calls).toMatch(/gh variable set ENABLE_CLOUDFLARE_DEPLOY (?!.*--env)/);
    expect(calls).toContain('gh workflow run deploy-staging.yml');
  });

  it('never shows a secret, passes one on a command line or leaves one on disk', () => {
    const { output } = provision('staging', FRESH_STAGING);

    // Only the fake's record of standard input may hold them.
    const received = path.join(state, 'received');
    expect(read('received')).toContain(TOKEN);
    fs.rmSync(received);
    const files = fs
      .readdirSync(state, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !['cf', 'gh', 'wslview'].includes(entry.name))
      .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
    for (const secret of [TOKEN, WORKER_SECRET, ACCOUNT_ID]) {
      expect(output).not.toContain(secret);
      expect(files.join('\n')).not.toContain(secret);
    }
  });

  it('reserves the Worker with a placeholder that has no bindings', () => {
    provision('staging', FRESH_STAGING);

    expect(JSON.parse(read('placeholder.json'))).toMatchObject({
      name: 'epi-coverage-staging',
      env: {},
    });
  });

  it('leaves an existing database and Worker alone', () => {
    fs.writeFileSync(path.join(state, 'database'), 'epi-coverage-staging');
    fs.writeFileSync(path.join(state, 'worker'), 'epi-coverage-staging');

    const { status } = provision('staging', [
      '', // ready to start
      '', // signed in
      '', // database exists
      'https://epi-coverage-staging.synthetic.workers.dev/',
      TOKEN,
      '', // GitHub Environment done
      '', // no Worker secrets
      'y', // enable deployments
      'n', // do not start a deployment
    ]);

    expect(status).toBe(0);
    expect(read('calls')).not.toMatch(/cf d1 create|cf deploy|gh workflow run/);
    expect(read('received')).toContain(`github staging CLOUDFLARE_API_TOKEN <- ${TOKEN}\n`);
  });

  it('asks again for a token Cloudflare refuses, and stores only the working one', () => {
    const answers = FRESH_STAGING.flatMap((answer) =>
      answer === TOKEN ? ['', 'synthetic-wrong-token', TOKEN] : [answer],
    );

    const { status } = provision('staging', answers);

    expect(status).toBe(0);
    expect(read('received')).not.toContain('synthetic-wrong-token');
    expect(read('received')).toContain(`github staging CLOUDFLARE_API_TOKEN <- ${TOKEN}\n`);
  });

  const FRESH_PRODUCTION = [
    '', // ready to start
    '', // signed in
    'y', // create the database
    '', // database created
    'y', // create the Worker
    'https://epi-coverage-production.synthetic.workers.dev',
    TOKEN,
    '', // GitHub Environment done
    '', // no Worker secrets
    'y', // enable deployments
  ];

  it('puts production behind approval and never starts its deployment', () => {
    const { status } = provision('production', FRESH_PRODUCTION);

    expect(status).toBe(0);
    const received = read('received');
    expect(received).toMatch(/"reviewers": \[\s*\{\s*"type": "User",\s*"id": 42/);
    expect(received).toContain(`github production PROD_D1_DATABASE_ID <- ${DATABASE_ID}\n`);
    expect(read('calls')).not.toContain('gh workflow run');
  });

  it('stores no production secret when GitHub did not keep the approval rule', () => {
    const { status, output } = provision('production', FRESH_PRODUCTION, {
      FAKE_REVIEWER_RULES: '0',
    });

    expect(status).toBe(1);
    expect(output).toContain('no secret was stored');
    expect(read('calls')).not.toContain('gh secret set');
  });

  it('refuses a target it does not know, before calling anything', () => {
    const { status, output } = provision('prod', []);

    expect(status).toBe(1);
    expect(output).toContain('Usage: scripts/provision.sh <staging|production>');
    expect(read('calls')).toBe('');
  });
});
