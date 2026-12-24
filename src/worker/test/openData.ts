import { openDataAnswerSchema, type OpenDataTable } from '@shared/openData';
import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import worker from '../index';
import { browser } from './signIn';

/** MOPH OpenData as the Worker sees it, and the scheduled run that asks it. All data is synthetic. */

type Answer = Response | Error;
export type Asked = { tableName: OpenDataTable; year: string };

/** One upstream record of the district; the codes and counts are made up. */
export const upstreamRecord = (over: Record<string, unknown> = {}) => ({
  id: 'synthetic-report',
  b_year: '2570',
  hospcode: '06422',
  areacode: '54060101',
  date_com: '202612010301',
  target: 8,
  result: 6,
  ...over,
});

/** MOPH answers 201 to a request that it accepts. */
export const upstreamAnswer = (...data: unknown[]) => Response.json({ data }, { status: 201 });

/**
 * Answers the Worker's requests to MOPH. `log` holds the requests and the pauses between them in order. A
 * pause takes no time, but moves the clock (which has to be faked).
 */
export function fakeMoph(answer: (asked: Asked, attempt: number) => Answer) {
  const moph = { requests: [] as Request[], asked: [] as string[], log: [] as (string | number)[] };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    moph.requests.push(request.clone() as Request);
    const asked = await request.json<Asked>();
    const pair = `${asked.tableName}:${asked.year}`;
    moph.asked.push(pair);
    moph.log.push(pair);
    const answered = answer(asked, moph.asked.filter((other) => other === pair).length);
    if (answered instanceof Error) throw answered;
    return answered;
  });
  vi.spyOn(scheduler, 'wait').mockImplementation(async (ms) => {
    moph.log.push(ms);
    vi.setSystemTime(Date.now() + ms);
  });
  return moph;
}

/** What Cloudflare does when the Cron Trigger is due. */
export const runSchedule = (bindings = env) =>
  worker.scheduled(createScheduledController(), bindings);

export const recordsSeen = async (table: OpenDataTable, fiscalYear = 2570) => {
  const response = await browser().get(`/api/opendata/${fiscalYear}/${table}`);
  expect(response.status).toBe(200);
  return openDataAnswerSchema.parse(await response.json()).records;
};

/** Writes a row straight to D1, as the data migration may: without the sync that wrote it. */
export const givenCached = (
  table: OpenDataTable,
  record: Record<string, unknown>,
  fiscalYear = 2570,
) =>
  env.DB.prepare(
    `INSERT INTO opendata_cache (table_name, fiscal_year, hospcode, areacode, raw_json)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(table, fiscalYear, record.hospcode, record.areacode, JSON.stringify(record))
    .run();

export const cachedRows = async () =>
  (await env.DB.prepare('SELECT * FROM opendata_cache ORDER BY id').all()).results;

export const resetOpenData = () =>
  env.DB.batch(
    ['opendata_cache', 'opendata_sync'].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
