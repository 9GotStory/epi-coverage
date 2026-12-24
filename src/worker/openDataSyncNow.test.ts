/**
 * Issue #254 — "sync OpenData now": a superadmin starts the sync over HTTP and reads how it went. MOPH is faked
 * at the outgoing request. All data is synthetic.
 */
import { openDataSyncAnswerSchema, openDataTableSchema } from '@shared/openData';
import { runDurableObjectAlarm } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { manualSync, ManualOpenDataSync } from './openDataSync';
import { resetRecords } from './test/epiRecords';
import {
  fakeMoph,
  givenCached,
  recordsSeen,
  resetOpenData,
  runSchedule,
  upstreamAnswer,
  upstreamRecord,
} from './test/openData';
import { type Browser, browser, signedInAs } from './test/signIn';

const TABLES = openDataTableSchema.options;
const NOW = '2026-12-01T03:00:00.000Z';
const SYNC = '/api/opendata/sync';

beforeEach(async () => {
  await resetRecords();
  await resetOpenData();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const superadmin = () => signedInAs({ role: 'superadmin', email: 'super@example.test' });

const start = (tab: Browser) => tab.post(SYNC, {});

async function syncOf(tab: Browser) {
  const response = await tab.get(SYNC);
  expect(response.status).toBe(200);
  return openDataSyncAnswerSchema.parse(await response.json());
}

/** Waits, in real time, for what happens in the background. */
async function until(happened: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await happened()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('It did not happen');
}

async function finished(tab: Browser) {
  await until(async () => !(await syncOf(tab)).running);
  return syncOf(tab);
}

/** MOPH that answers nothing until it is released. */
function heldMoph() {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const moph = fakeMoph(() => upstreamAnswer());
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (...request) => {
    await held;
    return answer(...request);
  });
  return { moph, release };
}

const codeOf = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

async function events() {
  const { results } = await env.DB.prepare(
    `SELECT log_id, user_id, email, action, details, ip_address, user_agent FROM audit_logs
     ORDER BY rowid`,
  ).all<{ details: string; action: string; log_id: string }>();
  return results.map((event) => ({ ...event, details: JSON.parse(event.details) }));
}

describe('a superadmin', () => {
  it('starts a sync that goes on in the background, and then sees how it went', async () => {
    const fresh = upstreamRecord({ target: 3 });
    await givenCached('s_epi1', upstreamRecord({ target: 1 }));
    const moph = fakeMoph(() => upstreamAnswer(fresh));
    const tab = await superadmin();
    expect(await syncOf(tab)).toEqual({ running: false, last: null, unfinished_start: null });

    const response = await start(tab);

    expect(response.status).toBe(202);
    const { sync_id } = (await response.json()) as { sync_id: string };
    expect(await finished(tab)).toEqual({
      running: false,
      unfinished_start: null,
      last: {
        sync_id,
        finished_at: expect.stringMatching(/^2026-12-01T03:00/),
        status: 'success',
        success: 5,
        failed: 0,
        fresh: 5,
        source: 'manual',
      },
    });
    expect(moph.asked).toEqual(TABLES.map((table) => `${table}:2570`));
    expect(await recordsSeen('s_epi1')).toEqual([fresh]);
  });

  it('sees that a sync is running, until it is over', async () => {
    const tab = await superadmin();
    const { release } = heldMoph();

    await start(tab);
    expect(await syncOf(tab)).toEqual({ running: true, last: null, unfinished_start: null });

    release();
    expect(await finished(tab)).toMatchObject({ last: { status: 'success' } });
  });

  it('sees what could not be fetched, as counts and without what MOPH answered', async () => {
    fakeMoph(({ tableName }) =>
      tableName === 's_epi2'
        ? new Response('synthetic 06422', { status: 403 })
        : upstreamAnswer(upstreamRecord()),
    );
    const tab = await superadmin();
    await start(tab);
    await finished(tab);
    const text = await (await tab.get(SYNC)).text();
    expect(JSON.parse(text)).toMatchObject({
      last: { status: 'partial_success', success: 4, failed: 1, fresh: 4 },
    });
    expect(text).not.toMatch(/06422|failed_details/);
  });

  it('sees how the daily sync went, too', async () => {
    fakeMoph(() => upstreamAnswer());
    await runSchedule();
    expect(await syncOf(await superadmin())).toMatchObject({
      running: false,
      last: { status: 'success', source: 'trigger' },
    });
  });

  it('is told of no outcome when the stored one cannot be read', async () => {
    await env.DB.prepare(
      `INSERT INTO audit_logs (log_id, user_id, email, action, details, timestamp)
       VALUES ('migrated', 'SYSTEM', 'Cron', 'sync_opendata', 'synthetic text', ?)`,
    )
      .bind(NOW)
      .run();
    expect(await syncOf(await superadmin())).toEqual({
      running: false,
      last: null,
      unfinished_start: null,
    });
  });
});

describe('the Audit Log', () => {
  it('names the superadmin twice: who started the sync from where, and how it went', async () => {
    fakeMoph(() => upstreamAnswer());
    const tab = await superadmin();
    const { sync_id } = (await (await start(tab)).json()) as { sync_id: string };
    await finished(tab);

    const actor = { user_id: 'U-1', email: 'super@example.test' };
    expect(await events()).toEqual([
      {
        ...actor,
        log_id: expect.any(String),
        action: 'start_opendata_sync',
        details: { sync_id },
        ip_address: expect.stringMatching(/^192\.0\.2\./),
        user_agent: 'Synthetic Browser/1.0',
      },
      {
        ...actor,
        log_id: sync_id,
        action: 'sync_opendata',
        details: {
          status: 'success',
          success: 5,
          failed: 0,
          fresh: 0,
          source: 'manual',
          failed_details: [],
        },
        ip_address: null,
        user_agent: null,
      },
    ]);
  });

  it('has the start before the sync is over', async () => {
    const { release } = heldMoph();
    const tab = await superadmin();
    await start(tab);
    expect(await events()).toMatchObject([{ action: 'start_opendata_sync' }]);
    release();
    await finished(tab);
  });
});

describe('nobody else', () => {
  it.each(['user', 'admin'])('a %s can neither start a sync nor see one', async (role) => {
    const moph = fakeMoph(() => upstreamAnswer());
    const tab = await signedInAs({ role });
    for (const response of [await start(tab), await tab.get(SYNC)]) {
      expect(response.status).toBe(403);
      expect(await codeOf(response)).toBe('FORBIDDEN');
    }
    expect(moph.asked).toEqual([]);
    expect(await events()).toEqual([]);
  });

  it('a visitor cannot', async () => {
    const moph = fakeMoph(() => upstreamAnswer());
    for (const response of [await start(browser()), await browser().get(SYNC)]) {
      expect(response.status).toBe(401);
    }
    expect(moph.asked).toEqual([]);
  });

  it('a page of another origin cannot', async () => {
    const moph = fakeMoph(() => upstreamAnswer());
    const response = await (await superadmin()).post(SYNC, {}, 'https://elsewhere.example.test');
    expect(response.status).toBe(403);
    expect(moph.asked).toEqual([]);
    expect(await events()).toEqual([]);
  });
});

describe('one at a time', () => {
  it('a second start is refused while the first is running, and leaves it alone', async () => {
    const { moph, release } = heldMoph();
    const tab = await superadmin();
    await start(tab);

    const response = await start(tab);
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('OPENDATA_SYNC_RUNNING');

    release();
    await finished(tab);
    expect(moph.asked).toHaveLength(TABLES.length);
    expect((await events()).map(({ action }) => action)).toEqual([
      'start_opendata_sync',
      'sync_opendata',
    ]);
  });

  it('of two starts at the same moment, one is refused', async () => {
    const { moph, release } = heldMoph();
    const tab = await superadmin();
    const responses = await Promise.all([start(tab), start(tab)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([202, 409]);
    release();
    await finished(tab);
    expect(moph.asked).toHaveLength(TABLES.length);
  });

  it('is refused while the daily sync is running', async () => {
    const { moph, release } = heldMoph();
    const daily = runSchedule();
    const tab = await superadmin();
    await until(async () => (await syncOf(tab)).running);

    expect((await start(tab)).status).toBe(409);

    release();
    await daily;
    expect(moph.asked).toHaveLength(TABLES.length);
  });

  it('makes the daily sync give way', async () => {
    const { moph, release } = heldMoph();
    const tab = await superadmin();
    await start(tab);
    await runSchedule();
    release();
    await finished(tab);
    expect(moph.asked).toHaveLength(TABLES.length);
  });
});

describe('the rate limit', () => {
  it('is one start in 5 minutes for the whole system, whoever asks', async () => {
    fakeMoph(() => upstreamAnswer());
    const tab = await superadmin();
    await start(tab);
    await finished(tab);

    const other = { id: 'U-2', google_id: 'synthetic-sub-2', email: 'other@example.test' };
    const second = await signedInAs({ ...other, role: 'superadmin' });
    vi.setSystemTime(Date.parse(NOW) + 5 * 60 * 1000 - 1500);
    const response = await start(second);
    expect(response.status).toBe(429);
    expect(await codeOf(response)).toBe('OPENDATA_SYNC_TOO_SOON');
    expect(response.headers.get('Retry-After')).toBe('2');

    vi.setSystemTime(Date.parse(NOW) + 5 * 60 * 1000);
    expect((await start(second)).status).toBe(202);
    await finished(second);
    expect((await events()).filter(({ action }) => action === 'start_opendata_sync')).toHaveLength(
      2,
    );
  });

  it('does not count the daily sync', async () => {
    fakeMoph(() => upstreamAnswer());
    await runSchedule();
    const tab = await superadmin();
    expect((await start(tab)).status).toBe(202);
    await finished(tab);
  });
});

describe('a sync that does not go as it should', () => {
  it('is recorded when D1 refuses what was fetched, and is not run again', async () => {
    const kept = upstreamRecord({ target: 1 });
    await givenCached('s_epi1', kept);
    const moph = fakeMoph(() => upstreamAnswer(upstreamRecord({ target: 2 })));
    await env.DB.prepare(
      `CREATE TRIGGER refuse_last BEFORE INSERT ON opendata_cache
       WHEN NEW.table_name = 's_epi_complete' BEGIN SELECT RAISE(ABORT, 'synthetic'); END`,
    ).run();
    const tab = await superadmin();
    try {
      await start(tab);
      expect(await finished(tab)).toMatchObject({ last: { status: 'commit_failure' } });
    } finally {
      await env.DB.prepare('DROP TRIGGER refuse_last').run();
    }
    await runDurableObjectAlarm(manualSync()); // what Cloudflare does after an alarm that failed
    expect(moph.asked).toHaveLength(TABLES.length);
    expect(await recordsSeen('s_epi1')).toEqual([kept]);
  });

  it('is not run again when only its end could not be written', async () => {
    const moph = fakeMoph(() => upstreamAnswer());
    await env.DB.prepare(
      `CREATE TRIGGER refuse_end BEFORE DELETE ON opendata_sync
       BEGIN SELECT RAISE(ABORT, 'synthetic'); END`,
    ).run();
    const tab = await superadmin();
    try {
      await start(tab);
      await until(async () => (await syncOf(tab)).last !== null);
    } finally {
      await env.DB.prepare('DROP TRIGGER refuse_end').run();
    }
    await runDurableObjectAlarm(manualSync());
    await finished(tab);
    expect(moph.asked).toHaveLength(TABLES.length);
  });

  it('holds up the next one for a minute at most when it could not be handed over', async () => {
    const moph = fakeMoph(() => upstreamAnswer());
    vi.spyOn(ManualOpenDataSync.prototype, 'start').mockRejectedValueOnce(new Error('synthetic'));
    const tab = await superadmin();
    expect((await start(tab)).status).toBe(500);

    vi.setSystemTime(Date.parse(NOW) + 60_000);
    // The superadmin sees that a start came to nothing, until another sync is over
    expect(await syncOf(tab)).toEqual({ running: false, last: null, unfinished_start: NOW });
    await runSchedule();
    expect(moph.asked).toHaveLength(TABLES.length);
    expect(await syncOf(tab)).toMatchObject({
      last: { source: 'trigger' },
      unfinished_start: null,
    });
  });

  it('keeps its turn when only the answer to the hand-over was lost', async () => {
    const { moph, release } = heldMoph();
    const handOver = ManualOpenDataSync.prototype.start;
    vi.spyOn(ManualOpenDataSync.prototype, 'start').mockImplementationOnce(async function (
      this: ManualOpenDataSync,
      sync,
    ) {
      await handOver.call(this, sync);
      await until(async () => vi.mocked(fetch).mock.calls.length > 0);
      throw new Error('synthetic lost answer');
    });
    const tab = await superadmin();
    expect((await start(tab)).status).toBe(500);

    expect(await syncOf(tab)).toMatchObject({ running: true });
    vi.setSystemTime(Date.parse(NOW) + 5 * 60_000);
    await runSchedule();
    expect((await start(tab)).status).toBe(409);

    release();
    expect(await finished(tab)).toMatchObject({ last: { source: 'manual', status: 'success' } });
    expect(moph.asked).toHaveLength(TABLES.length);
  });
});
