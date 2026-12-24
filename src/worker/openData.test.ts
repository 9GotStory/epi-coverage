/**
 * Issue #253 — aggregate HDC OpenData: the daily sync through the scheduled entry of the Worker, and reading
 * over HTTP. MOPH is faked at the outgoing request. All data is synthetic.
 *
 * Carries over the behaviour of the GAS tests opendata-contracts, opendata-sync-lifecycle,
 * opendata-cache-schema and opendata-router-source (Issues #14, #15, #16, #35, #37).
 */
import { type OpenDataTable, openDataTableSchema } from '@shared/openData';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRecords } from './test/epiRecords';
import {
  cachedRows,
  fakeMoph,
  givenCached,
  recordsSeen,
  resetOpenData,
  runSchedule,
  upstreamAnswer,
  upstreamRecord,
} from './test/openData';
import { browser, signedInAs } from './test/signIn';
import { givenRule } from './test/vaccineRules';

const TABLES = openDataTableSchema.options;
const NOW = '2026-12-01T19:00:00.000Z';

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

/** The events of the sync, with their details read. */
async function syncEvents() {
  const { results } = await env.DB.prepare(
    `SELECT user_id, email, details, ip_address, user_agent FROM audit_logs
     WHERE action = 'sync_opendata' ORDER BY rowid`,
  ).all<{ details: string }>();
  return results.map(({ details, ...event }) => ({ ...event, ...JSON.parse(details) }));
}

const html = (status: number) =>
  new Response('<!DOCTYPE html><p>synthetic 06422</p>', {
    status,
    headers: { 'Content-Type': 'text/html' },
  });

describe('the daily sync', () => {
  it('asks MOPH for every dataset of every known Fiscal Year, newest first', async () => {
    await givenRule({ fiscal_year: 2569 });
    const moph = fakeMoph(() => upstreamAnswer());

    await runSchedule();

    expect(moph.asked).toEqual([
      ...TABLES.map((table) => `${table}:2570`),
      ...TABLES.map((table) => `${table}:2569`),
    ]);
    const request = moph.requests[0]!;
    expect([request.method, request.url]).toEqual([
      'POST',
      'https://opendata.moph.go.th/api/report_data',
    ]);
    expect(await request.json()).toEqual({
      tableName: 's_epi1',
      year: '2570',
      province: '54',
      type: 'json',
      limit: 10_000,
    });
  });

  it('says honestly who asks', async () => {
    const moph = fakeMoph(() => upstreamAnswer());
    await runSchedule();
    for (const { headers } of moph.requests) {
      expect(headers.get('User-Agent')).toMatch(/^EPI-Coverage /);
      expect(headers.get('User-Agent')).not.toContain('Mozilla');
    }
  });

  it('includes the new Fiscal Year on 1 October in Thailand, when it is still September in UTC', async () => {
    vi.setSystemTime('2027-09-30T19:00:00.000Z');
    const moph = fakeMoph(() => upstreamAnswer());
    await runSchedule();
    expect(moph.asked[0]).toBe('s_epi1:2571');
  });

  it('keeps one row per upstream record of the district, with the whole record as it was sent', async () => {
    const first = upstreamRecord({ hosname: 'รพ.สต. จำลอง "ก"', nested: { target10: '08' } });
    const second = upstreamRecord({ hospcode: '00588', areacode: '54060202' });
    fakeMoph(({ tableName }) =>
      tableName === 's_epi1'
        ? upstreamAnswer(
            first,
            upstreamRecord({ areacode: '54050101' }), // another district
            upstreamRecord({ areacode: null }),
            null,
            second,
          )
        : upstreamAnswer(),
    );

    await runSchedule();

    const rows = await cachedRows();
    expect(rows).toEqual([
      expect.objectContaining({
        table_name: 's_epi1',
        fiscal_year: 2570,
        hospcode: '06422',
        areacode: '54060101',
        raw_json: JSON.stringify(first),
      }),
      expect.objectContaining({ hospcode: '00588', raw_json: JSON.stringify(second) }),
    ]);
    expect(rows[0]!.sync_id).toMatch(/^[\da-f-]{36}$/);
    expect(rows[1]!.sync_id).toBe(rows[0]!.sync_id);
    expect(Date.parse(String(rows[0]!.updated_at))).toBeGreaterThanOrEqual(Date.parse(NOW));
    expect(await recordsSeen('s_epi1')).toEqual([first, second]);
  });

  it.each([
    ['a number', 6413, '6413'],
    ['zero', 0, '0'],
    ['null', null, ''],
    ['missing', undefined, ''],
  ])(
    'stores a Facility Code that is %s as text, and leaves the record alone',
    async (_, hospcode, text) => {
      const record = upstreamRecord({ hospcode, areacode: 54060101 });
      fakeMoph(({ tableName }) =>
        tableName === 's_epi2' ? upstreamAnswer(record) : upstreamAnswer(),
      );
      await runSchedule();
      expect(await cachedRows()).toEqual([
        expect.objectContaining({
          hospcode: text,
          areacode: '54060101',
          raw_json: JSON.stringify(record),
        }),
      ]);
    },
  );

  it('keeps every record of a dataset with more than one statement can hold, in order', async () => {
    const records = Array.from({ length: 450 }, (_, target) => upstreamRecord({ target }));
    fakeMoph(({ tableName }) =>
      tableName === 's_epi_complete' ? upstreamAnswer(...records) : upstreamAnswer(),
    );
    await runSchedule();
    expect(await recordsSeen('s_epi_complete')).toEqual(records);
  });

  it('replaces what a dataset had, also with fewer rows or none', async () => {
    await givenCached('s_epi1', upstreamRecord({ target: 1 }));
    await givenCached('s_epi1', upstreamRecord({ target: 2, areacode: '54060202' }));
    await givenCached('s_epi2', upstreamRecord());
    const fresh = upstreamRecord({ target: 3 });
    fakeMoph(({ tableName }) =>
      tableName === 's_epi1' ? upstreamAnswer(fresh) : upstreamAnswer(),
    );

    await runSchedule();

    expect(await recordsSeen('s_epi1')).toEqual([fresh]);
    expect(await recordsSeen('s_epi2')).toEqual([]);
    expect(await syncEvents()).toMatchObject([{ status: 'success', success: 5, failed: 0 }]);
  });

  it('writes one event of the system, with counts only', async () => {
    fakeMoph(() => upstreamAnswer(upstreamRecord()));
    await runSchedule();
    expect(await syncEvents()).toEqual([
      {
        user_id: 'SYSTEM',
        email: 'Cron',
        ip_address: null,
        user_agent: null,
        status: 'success',
        success: 5,
        failed: 0,
        fresh: 5,
        failed_details: [],
        source: 'trigger',
      },
    ]);
  });

  it('touches no Individual EPI Record, Batch or Dashboard Summary', async () => {
    fakeMoph(() => upstreamAnswer(upstreamRecord()));
    await runSchedule();
    for (const table of ['epi_records', 'import_batches', 'dashboard_summaries']) {
      expect(await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first('n')).toBe(0);
    }
  });
});

describe('pacing and retries (ADR-0004)', () => {
  it('waits 2 seconds between datasets and not after the last', async () => {
    const moph = fakeMoph(() => upstreamAnswer());
    await runSchedule();
    expect(moph.log).toEqual(
      TABLES.flatMap((table, index) =>
        (index === 0 ? [] : [2000]).concat(`${table}:2570` as never),
      ),
    );
  });

  it('sends the next request only after the answer to the one before', async () => {
    let open = 0;
    let mostOpen = 0;
    fakeMoph(() => upstreamAnswer());
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (...request) => {
      mostOpen = Math.max(mostOpen, ++open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open--;
      return answer(...request);
    });
    await runSchedule();
    expect(mostOpen).toBe(1);
  });

  it.each([429, 500, 503, 599])('recovers from a %i after 5 and 10 seconds', async (status) => {
    const moph = fakeMoph(({ tableName }, attempt) =>
      tableName === 's_epi1' && attempt < 3 ? html(status) : upstreamAnswer(upstreamRecord()),
    );
    await runSchedule();
    const pair = 's_epi1:2570';
    expect(moph.log.slice(0, 7)).toEqual([pair, 5000, pair, 10_000, pair, 2000, 's_epi2:2570']);
    // A failure that was got over is not told
    expect(await syncEvents()).toMatchObject([
      { status: 'success', success: 5, failed: 0, failed_details: [] },
    ]);
  });

  it('gives up after the third attempt, without another wait for it', async () => {
    const moph = fakeMoph(({ tableName }) =>
      tableName === 's_epi1' ? html(503) : upstreamAnswer(),
    );
    await runSchedule();
    const pair = 's_epi1:2570';
    expect(moph.log.slice(0, 7)).toEqual([pair, 5000, pair, 10_000, pair, 2000, 's_epi2:2570']);
    expect(await syncEvents()).toMatchObject([{ status: 'partial_success', failed: 1 }]);
  });

  it.each<[string, () => Response | Error]>([
    ['a 403', () => html(403)],
    ['a request that fails', () => new TypeError('synthetic network failure')],
    ['an answer that is not JSON', () => html(200)],
  ])('does not repeat %s', async (_, answer) => {
    const moph = fakeMoph(answer);
    await runSchedule();
    expect(moph.asked).toEqual(TABLES.map((table) => `${table}:2570`));
  });

  it('starts nothing that the 15 minutes of a run may not suffice for, and records it', async () => {
    const kept = upstreamRecord();
    await givenCached('s_epi_complete', kept);
    const moph = fakeMoph(({ tableName }) => {
      if (tableName === 's_epi5') vi.setSystemTime(Date.parse(NOW) + 12 * 60 * 1000);
      return upstreamAnswer();
    });
    await runSchedule();
    expect(moph.asked).not.toContain('s_epi_complete:2570');
    expect(await recordsSeen('s_epi_complete')).toEqual([kept]);
    expect(await syncEvents()).toMatchObject([
      {
        status: 'partial_success',
        failed_details: [{ pair: 's_epi_complete:2570', category: 'not_attempted' }],
      },
    ]);
  });
});

describe('a sync that fails', () => {
  const old = upstreamRecord({ target: 1 });
  const fresh = upstreamRecord({ target: 2 });

  it('keeps the rows of the dataset that failed, exactly, and replaces the others', async () => {
    for (const table of TABLES) await givenCached(table, old);
    const before = await cachedRows();
    fakeMoph(({ tableName }) => (tableName === 's_epi2' ? html(403) : upstreamAnswer(fresh)));

    await runSchedule();

    const after = await cachedRows();
    expect(after.filter((row) => row.table_name === 's_epi2')).toEqual(
      before.filter((row) => row.table_name === 's_epi2'),
    );
    expect(await recordsSeen('s_epi1')).toEqual([fresh]);
    expect(await syncEvents()).toMatchObject([
      { status: 'partial_success', success: 4, failed: 1, fresh: 4 },
    ]);
  });

  it('keeps everything when every dataset failed, and does not call that a success', async () => {
    for (const table of TABLES) await givenCached(table, old);
    const before = await cachedRows();
    fakeMoph(() => html(403));

    await runSchedule();

    expect(await cachedRows()).toEqual(before);
    expect(await syncEvents()).toMatchObject([
      { status: 'upstream_failure', success: 0, failed: 5, fresh: 0 },
    ]);
  });

  it('tells per dataset what went wrong, and never quotes the answer', async () => {
    const answers: Record<OpenDataTable, () => Response | Error> = {
      s_epi1: () => html(200),
      s_epi2: () => new Response('{"data": [06422', { status: 200 }),
      s_epi3: () => Response.json({ rows: ['06422'] }),
      s_epi5: () => Response.json({ error: 'synthetic 06422' }),
      s_epi_complete: () => new TypeError('synthetic 06422'),
    };
    fakeMoph(({ tableName }) => answers[tableName]());

    await runSchedule();

    const [event] = await syncEvents();
    expect(event.failed_details).toEqual([
      {
        pair: 's_epi1:2570',
        category: 'non_json',
        diagnostic: 'opendata_upstream status=200 content-type=text/html',
      },
      expect.objectContaining({ pair: 's_epi2:2570', category: 'malformed_json' }),
      expect.objectContaining({ pair: 's_epi3:2570', category: 'invalid_contract' }),
      expect.objectContaining({ pair: 's_epi5:2570', category: 'json_error' }),
      { pair: 's_epi_complete:2570', category: 'http_error', diagnostic: 'request_failed' },
    ]);
    expect(JSON.stringify(event)).not.toMatch(/06422|DOCTYPE/);
  });

  it('cuts off a content type of any length', async () => {
    fakeMoph(() => new Response('x', { headers: { 'Content-Type': `text/${'x'.repeat(300)}` } }));
    await runSchedule();
    const [event] = await syncEvents();
    expect(event.failed_details[0].diagnostic).toHaveLength(200);
  });

  it.each([400, 404])(
    'takes a success that says %i in its body for a failure',
    async (statusCode) => {
      await givenCached('s_epi1', old);
      fakeMoph(() => Response.json({ statusCode, data: [] }));
      await runSchedule();
      expect(await recordsSeen('s_epi1')).toEqual([old]);
      expect(await syncEvents()).toMatchObject([{ status: 'upstream_failure' }]);
    },
  );

  it('writes nothing of a sync that D1 refuses, and records that', async () => {
    await givenCached('s_epi1', old);
    const before = await cachedRows();
    fakeMoph(() => upstreamAnswer(fresh));
    await env.DB.prepare(
      `CREATE TRIGGER refuse_last BEFORE INSERT ON opendata_cache
       WHEN NEW.table_name = 's_epi_complete' BEGIN SELECT RAISE(ABORT, 'synthetic'); END`,
    ).run();
    try {
      await expect(runSchedule()).rejects.toThrow('synthetic');
    } finally {
      await env.DB.prepare('DROP TRIGGER refuse_last').run();
    }

    expect(await cachedRows()).toEqual(before);
    expect(await syncEvents()).toMatchObject([{ status: 'commit_failure' }]);
    // and the next one is not held up
    await runSchedule();
    expect(await recordsSeen('s_epi1')).toEqual([fresh]);
  });

  it('does not record a failure when only the answer of D1 was lost', async () => {
    fakeMoph(() => upstreamAnswer(fresh));
    const db = new Proxy(env.DB, {
      get(target, name) {
        if (name !== 'batch') return Reflect.get(target, name).bind(target);
        return async (statements: D1PreparedStatement[]) => {
          await target.batch(statements);
          throw new Error('synthetic lost answer');
        };
      },
    });
    await expect(runSchedule({ ...env, DB: db })).rejects.toThrow('synthetic lost answer');
    expect(await recordsSeen('s_epi1')).toEqual([fresh]);
    expect(await syncEvents()).toMatchObject([{ status: 'success' }]);
  });
});

describe('two syncs at once', () => {
  it('the second does nothing while the first is running', async () => {
    let second: Promise<void> | undefined;
    const moph = fakeMoph(() => upstreamAnswer());
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (...request) => {
      await (second ??= runSchedule());
      return answer(...request);
    });

    await runSchedule();

    expect(moph.asked).toHaveLength(TABLES.length);
    expect(await syncEvents()).toHaveLength(1);
  });

  it('one that was cut off gives way after 15 minutes', async () => {
    await env.DB.prepare('INSERT INTO opendata_sync VALUES (1, ?, ?)')
      .bind('cut-off', '2026-12-01T19:15:00.000Z')
      .run();
    const moph = fakeMoph(() => upstreamAnswer());

    vi.setSystemTime('2026-12-01T19:14:59.999Z');
    await runSchedule();
    expect(moph.asked).toEqual([]);

    vi.setSystemTime('2026-12-01T19:15:00.000Z');
    await runSchedule();
    expect(moph.asked).toHaveLength(TABLES.length);
  });
});

describe('GET /api/opendata/:fiscalYear/:table', () => {
  it('answers a visitor and a User alike, only with the dataset and year asked for', async () => {
    const wanted = upstreamRecord();
    await givenRule({ fiscal_year: 2569 });
    await givenCached('s_epi1', wanted);
    await givenCached('s_epi2', upstreamRecord({ target: 2 }));
    await givenCached('s_epi1', upstreamRecord({ target: 3 }), 2569);

    for (const tab of [browser(), await signedInAs({})]) {
      const response = await tab.get('/api/opendata/2570/s_epi1');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ records: [wanted] });
    }
  });

  it('never asks MOPH, not even while nothing has been fetched', async () => {
    const moph = fakeMoph(() => upstreamAnswer(upstreamRecord()));
    expect(await recordsSeen('s_epi1')).toEqual([]);
    expect(moph.asked).toEqual([]);
  });

  it.each([
    ['a dataset that is not kept', '2570/s_other'],
    ['a year that is no year', '25x0/s_epi1'],
    ['a year out of range', '1999/s_epi1'],
    ['a Fiscal Year this system does not know', '2560/s_epi1'],
  ])('refuses %s', async (_, path) => {
    const moph = fakeMoph(() => upstreamAnswer());
    const response = await browser().get(`/api/opendata/${path}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_OPENDATA_REQUEST' } });
    expect(moph.asked).toEqual([]);
  });
});
