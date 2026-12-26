/**
 * Issue #302 — whether the weekly backup works, over HTTP, as a superadmin sees it. All data is synthetic.
 */
import { backupStatusSchema } from '@shared/backupStatus';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { app } from './app';
import { givenSession, givenUser, resetAccounts } from './test/accounts';
import { browser, signedInAs } from './test/signIn';

const STATUS = '/api/backup-status';
/** Sunday 27 December 2026, 03:00:05 in Thailand. */
const SUNDAY = '2026-12-26T20:00:05.000Z';
const NEXT_SUNDAY = '2027-01-02T20:00:05.000Z';
const EIGHT_DAYS_LATER = '2027-01-03T20:00:05.000Z';

const at = (time: string) => vi.setSystemTime(new Date(time));

/** When the database of this environment was set up, in the form that the migrations store. */
const givenDatabaseSince = (time: string) =>
  env.DB.prepare('UPDATE d1_migrations SET applied_at = ?').bind(time).run();

beforeEach(async () => {
  await resetAccounts();
  await givenDatabaseSince('2026-01-01 00:00:00');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(SUNDAY) });
});
afterEach(() => {
  vi.useRealTimers();
});

const givenEvent = (timestamp: string, details: object, action = 'backup_database') =>
  env.DB.prepare(
    `INSERT INTO audit_logs (log_id, user_id, email, action, details, timestamp)
     VALUES (?, 'SYSTEM', 'Cron', ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), action, JSON.stringify(details), timestamp)
    .run();

const givenSuccess = (timestamp: string) =>
  givenEvent(timestamp, {
    status: 'success',
    file: 'weekly/synthetic.sql.gz',
    rows: { users: 1 },
    too_long: 0,
  });
const givenFailure = (timestamp: string, step: string) =>
  givenEvent(timestamp, { status: 'failure', step });

const superadmin = () => signedInAs({ role: 'superadmin', email: 'super@example.test' });

/** The answer exactly as it was sent, so that a field too many shows. */
async function statusOf() {
  const response = await (await superadmin()).get(STATUS);
  expect(response.status).toBe(200);
  const answer = await response.json();
  expect(backupStatusSchema.parse(answer)).toEqual(answer);
  return answer;
}

it('is ok up to 8 days after a backup, and then overdue', async () => {
  await givenSuccess(SUNDAY);
  at(EIGHT_DAYS_LATER);
  expect(await statusOf()).toEqual({ state: 'ok', last_backup: SUNDAY });

  await resetAccounts();
  await givenSuccess(SUNDAY);
  at('2027-01-03T20:00:05.001Z');
  expect(await statusOf()).toEqual({ state: 'overdue', last_backup: SUNDAY });
});

it('names the step of a failed run and the last backup before it', async () => {
  await givenSuccess(SUNDAY);
  await givenFailure(NEXT_SUNDAY, 'write_file');
  at(NEXT_SUNDAY);
  expect(await statusOf()).toEqual({
    state: 'failed',
    step: 'write_file',
    failed_at: NEXT_SUNDAY,
    last_backup: SUNDAY,
  });
});

it('says that there is no backup when the only run failed', async () => {
  await givenFailure(SUNDAY, 'read_database');
  expect(await statusOf()).toEqual({
    state: 'failed',
    step: 'read_database',
    failed_at: SUNDAY,
    last_backup: null,
  });
});

it('counts the new file as a backup when only the old ones could not be deleted', async () => {
  await givenSuccess(SUNDAY);
  await givenFailure(NEXT_SUNDAY, 'delete_old_backups');
  at(NEXT_SUNDAY);
  expect(await statusOf()).toEqual({
    state: 'failed',
    step: 'delete_old_backups',
    failed_at: NEXT_SUNDAY,
    last_backup: NEXT_SUNDAY,
  });
});

it('is ok again after a run that works', async () => {
  await givenFailure(SUNDAY, 'write_file');
  await givenSuccess(NEXT_SUNDAY);
  at(NEXT_SUNDAY);
  expect(await statusOf()).toEqual({ state: 'ok', last_backup: NEXT_SUNDAY });
});

it('is overdue when nothing has run since a failure', async () => {
  await givenSuccess(SUNDAY);
  await givenFailure(NEXT_SUNDAY, 'write_file');
  at('2027-01-11T00:00:00.000Z');
  expect(await statusOf()).toEqual({ state: 'overdue', last_backup: SUNDAY });
});

it('waits for the first backup for 8 days from the first migration', async () => {
  await givenDatabaseSince('2026-12-18 20:00:05');
  expect(await statusOf()).toEqual({ state: 'waiting' });

  await resetAccounts();
  await givenDatabaseSince('2026-12-18 20:00:04');
  expect(await statusOf()).toEqual({ state: 'overdue', last_backup: null });
});

it('looks at no other event', async () => {
  await givenSuccess(SUNDAY);
  await givenEvent(NEXT_SUNDAY, { status: 'failure', step: 'write_file' }, 'sync_opendata');
  at(NEXT_SUNDAY);
  expect(await statusOf()).toEqual({ state: 'ok', last_backup: SUNDAY });
});

it('says so in an environment that makes no backups', async () => {
  await givenUser({ role: 'superadmin' });
  const headers = { Cookie: await givenSession('U-1') };
  const response = await app.request(STATUS, { headers }, { ...env, BACKUPS: undefined });
  expect(await response.json()).toEqual({ state: 'none' });
});

it('is only for a superadmin', async () => {
  for (const role of ['user', 'admin']) {
    await resetAccounts();
    expect((await (await signedInAs({ role })).get(STATUS)).status).toBe(403);
  }
  expect((await browser().get(STATUS)).status).toBe(401);
});
