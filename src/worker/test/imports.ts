import {
  importBatchSchema,
  importHistoryAnswerSchema,
  type ImportMode,
  importPreflightSchema,
} from '@shared/imports';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import { utils, write } from 'xlsx';
import { type Browser, signedInAs } from './signIn';

/** HDC files, and how an administrator's browser imports them. All data is synthetic. */

/** A child of the 1-year Age Group of Fiscal Year 2569. The PID follows the CID. */
export const child = (overrides: Record<string, unknown> = {}) => ({
  hoscode: '00588',
  hosname: 'รพ.สต. จำลอง',
  pid: '1',
  cid: '0000000000001',
  name: 'ข้อมูล',
  lname: 'จำลอง',
  birth: '2025-01-01',
  bcg_date: '2025-01-01',
  ...(overrides.cid ? { pid: String(Number(overrides.cid) || 1) } : {}),
  ...overrides,
});

/** Children of one Facility who differ only in their identifiers. */
export const children = (count: number, overrides: Record<string, unknown> = {}, from = 1) =>
  Array.from({ length: count }, (_, i) =>
    child({ cid: String(from + i).padStart(13, '0'), ...overrides }),
  );

export const jsonFile = (rows: unknown, name = 'EPI-1YEAR.json') =>
  new File([typeof rows === 'string' ? rows : JSON.stringify(rows)], name);

export const workbookFile = (rows: Record<string, unknown>[], bookType: 'xlsx' | 'biff8') => {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.json_to_sheet(rows), 'HDC');
  const bytes = write(book, { type: 'array', bookType }) as ArrayBuffer;
  return new File([bytes], bookType === 'xlsx' ? 'EPI.xlsx' : 'EPI.xls');
};

const asFile = (content: File | unknown[]) =>
  content instanceof File ? content : jsonFile(content, 'EPI.json');

type Fields = Record<string, string | number>;

function formOf(file: File | unknown[], fields: Fields = {}) {
  const form = new FormData();
  form.set('file', asFile(file));
  for (const [name, value] of Object.entries(fields)) form.set(name, String(value));
  return form;
}

let importers = 0;
/** The rate limit counts per User, so every administrator is a new one. */
export const importer = (overrides: Parameters<typeof signedInAs>[0] = {}) => {
  const id = `importer-${++importers}`;
  return signedInAs({ id, google_id: id, role: 'admin', email: 'boss@example.test', ...overrides });
};

export const sendPreflight = (
  tab: Browser,
  file: File | unknown[],
  path = '2569/1yr',
  fields?: Fields,
) => tab.post(`/api/imports/${path}/preflight`, formOf(file, fields));

export async function preflight(
  tab: Browser,
  file: File | unknown[],
  path?: string,
  mode: ImportMode = 'merge',
) {
  const response = await sendPreflight(tab, file, path, { mode });
  expect(response.status, await response.clone().text()).toBe(200);
  return importPreflightSchema.parse(await response.json());
}

/** Sends a confirmation as it is given, right or wrong. */
export const sendConfirmation = (
  tab: Browser,
  file: File | unknown[],
  fields: Fields,
  batchId: string = crypto.randomUUID(),
  path = '2569/1yr',
) => tab.put(`/api/imports/${path}/${batchId}`, formOf(file, fields));

/** The way an administrator imports: Preflight, type every number it asks for, confirm. */
export async function importFile(
  tab: Browser,
  file: File | unknown[],
  { path = '2569/1yr', batchId = crypto.randomUUID() as string, mode = 'merge' as ImportMode } = {},
) {
  const seen = await preflight(tab, file, path, mode);
  const typed = Object.fromEntries(
    Object.entries(seen.required_confirmations ?? {}).map(([name, count]) => [name, String(count)]),
  );
  const fields = { mode, fingerprint: seen.fingerprint, progress: seen.progress, ...typed };
  const response = await sendConfirmation(tab, file, fields, batchId, path);
  expect(response.status, await response.clone().text()).toBe(200);
  return importBatchSchema.parse(await response.json());
}

export async function historyOf(tab: Browser, path = '2569/1yr') {
  const response = await tab.get(`/api/imports/${path}`);
  expect(response.status).toBe(200);
  return importHistoryAnswerSchema.parse(await response.json()).batches;
}

/** Everything an Import may write, to prove that nothing of one is there. */
export async function everythingStored() {
  const tables = ['epi_records', 'import_batches', 'audit_logs'];
  const results = await env.DB.batch(
    tables.map((table) => env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`)),
  );
  return results.map((result) => result.results);
}
