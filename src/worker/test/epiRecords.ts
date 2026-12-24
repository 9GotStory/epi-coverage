import { epiRecordsAnswerSchema } from '@shared/epiRecords';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import { resetAccounts } from './accounts';
import type { Browser } from './signIn';

/** Individual EPI Records in the local D1, and how a browser reads them. All data is synthetic. */

const storedRecord = {
  age_group: '1yr',
  fiscal_year: 2570 as unknown,
  hoscode: '06422',
  pid: '0001',
  cid: '000000*******',
  sex: '1',
  birth: '2025-11-20',
  check_vhid: '00420601',
  fields:
    '{"hosname":"รพ.สต. จำลอง","name":"เด็ก","lname":"จำลอง","bcg_date":"2025-11-20","bcg_hospcode":"00588"}',
  is_active: 1 as unknown,
  batch_id: 'batch-1',
  last_seen_batch: 'batch-1',
  deactivated_by_batch: null as string | null,
};

/** Writes a record straight to D1, so that a test chooses every column, also those no Import can set. */
export const givenRecord = (
  overrides: Partial<Record<keyof typeof storedRecord, unknown>> = {},
) => {
  const record = { ...storedRecord, ...overrides };
  return env.DB.prepare(
    `INSERT INTO epi_records (${Object.keys(record).join(', ')})
     VALUES (${Object.keys(record).fill('?').join(', ')})`,
  )
    .bind(...Object.values(record))
    .run();
};

/** Writes the Audit Log event of a Batch, so that a test chooses its time and scope. */
export const givenImportEvent = (
  timestamp: string,
  scope: { age_group: string | null; fiscal_year: number | null },
  action = 'cleanup_epi_data',
) =>
  env.DB.prepare(
    `INSERT INTO audit_logs
       (log_id, user_id, email, action, details, timestamp, age_group, fiscal_year)
     VALUES (?, 'U-9', 'boss@example.test', ?, 'Batch b: 0 deactivated (merge).', ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), action, timestamp, scope.age_group, scope.fiscal_year)
    .run();

export const answerTo = async (tab: Browser, path = '2570/1yr') => {
  const response = await tab.get(`/api/epi-records/${path}`);
  expect(response.status).toBe(200);
  return epiRecordsAnswerSchema.parse(await response.json());
};

export const pidsSeenBy = async (tab: Browser, path?: string) =>
  (await answerTo(tab, path)).records.map((record) => record.pid);

export const resetRecords = async () => {
  await resetAccounts();
  await env.DB.batch(
    ['epi_records', 'import_batches', 'vaccine_rules', 'dashboard_summaries'].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
};
