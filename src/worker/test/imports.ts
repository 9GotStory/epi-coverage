import {
  importBatchSchema,
  importHistoryAnswerSchema,
  type ImportMode,
  importPreflightSchema,
  importUndoPreviewSchema,
  importUndoSchema,
} from '@shared/imports';
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import { utils, write } from 'xlsx';
import { givenRecord } from './epiRecords';
import { type Browser, browser, signedInAs } from './signIn';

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

/** What HDC Data Exchange delivers: one file, encrypted with the password that the Worker holds. `null`: not encrypted. */
export async function zipFile(
  files: File[],
  {
    password = env.HDC_ZIP_PASSWORD,
    zipCrypto = false,
    name = 'EPI.zip',
  }: { password?: string | null; zipCrypto?: boolean; name?: string } = {},
) {
  const zip = new ZipWriter(new BlobWriter(), {
    password: password ?? undefined,
    zipCrypto,
    useWebWorkers: false,
  });
  for (const file of files) await zip.add(file.name, new BlobReader(file));
  return new File([await zip.close()], name);
}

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
  const tables = ['epi_records', 'import_batches', 'audit_logs', 'dashboard_summaries'];
  const results = await env.DB.batch(
    tables.map((table) => env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`)),
  );
  return results.map((result) => result.results);
}

/** What an Import Undo of the latest Batch would change, or why there is none. */
export async function undoPreviewOf(tab: Browser, path = '2569/1yr') {
  const response = await tab.get(`/api/imports/${path}/undo`);
  expect(response.status, await response.clone().text()).toBe(200);
  return importUndoPreviewSchema.parse(await response.json());
}

/** Asks for the Import Undo of a Batch, whether it can be undone or not. */
export const sendUndo = (tab: Browser, batchId: string, path = '2569/1yr') =>
  tab.post(`/api/imports/${path}/${batchId}/undo`, undefined);

/** The way an administrator undoes: look at the preview, then confirm it. */
export async function undoLatest(tab: Browser, path?: string) {
  const { batch } = await undoPreviewOf(tab, path);
  const response = await sendUndo(tab, batch!.batch_id, path);
  expect(response.status, await response.clone().text()).toBe(200);
  return importUndoSchema.parse(await response.json());
}

/** Everything the Audit Log holds about one action, also what its page does not show. */
export const eventsOf = async (action: string) =>
  (await env.DB.prepare('SELECT * FROM audit_logs WHERE action = ?').bind(action).all()).results;

/** A record that is stored already and matches `child()`. */
export const storedChild = (overrides: Parameters<typeof givenRecord>[0] = {}) =>
  givenRecord({
    fiscal_year: 2569,
    hoscode: '00588',
    pid: '1',
    cid: '0000000000001',
    sex: '',
    birth: '2025-01-01',
    check_vhid: '',
    ...overrides,
  });

export const storedChildren = async (
  count: number,
  overrides: Parameters<typeof givenRecord>[0] = {},
) => {
  for (let i = 1; i <= count; i++) {
    await storedChild({ pid: String(i), cid: String(i).padStart(13, '0'), ...overrides });
  }
};

/**
 * A browser of the same Session, for which `meanwhile` happens just before the write transaction: the
 * second D1 batch of a confirmation, and the first one of an Import Undo. `bindings` are those of a scheduled
 * run to which the same happens.
 */
export const interrupted = (tab: Browser, meanwhile: () => Promise<unknown>, writing = 2) => {
  let batches = 0;
  const batch: D1Database['batch'] = async (statements) => {
    if (++batches === writing) await meanwhile();
    return env.DB.batch(statements);
  };
  const db = new Proxy(env.DB, {
    get: (target, name) => {
      if (name === 'batch') return batch;
      const value = Reflect.get(target, name) as unknown;
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  const bindings = { ...env, DB: db } as typeof env;
  const slow = browser(undefined, bindings);
  for (const [name, value] of tab.cookies) slow.cookies.set(name, value);
  return { slow, bindings, happened: () => batches >= writing };
};
