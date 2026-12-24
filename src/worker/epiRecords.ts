import type { EpiRecordsAnswer, StoredEpiRecord } from '@shared/epiRecords';
import { Hono } from 'hono';
import { DISTRICT_OFFICE, requireUser, visibleFacility } from './access';
import { addressOf, NO_SUCH_ADDRESS } from './address';
import type { AppEnv } from './env';

/** Individual EPI Records (docs/spec.md §3.1). */
export const epiRecords = new Hono<AppEnv>();

epiRecords.use(requireUser);

epiRecords.get('/:fiscalYear/:ageGroup', async (c) => {
  const address = addressOf(c);
  if (!address) {
    return c.json(
      { error: { code: 'INVALID_EPI_RECORDS_REQUEST', message: NO_SUCH_ADDRESS } },
      400,
    );
  }
  const facility = visibleFacility(c.var.user, c.req.query('hoscode'));
  if (!facility) {
    return c.json({ error: { code: 'NO_FACILITY', message: 'This User has no Facility.' } }, 403);
  }
  const { age_group, fiscal_year } = address;
  const [found, imported] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT hoscode, pid, cid, sex, birth, check_vhid, fields FROM epi_records
       WHERE age_group = ? AND fiscal_year = ? AND is_active = 1 AND (? OR hoscode = ?) ORDER BY id`,
    ).bind(age_group, fiscal_year, facility === DISTRICT_OFFICE ? 1 : 0, facility),
    c.env.DB.prepare(
      `SELECT max(timestamp) AS as_of FROM audit_logs
       WHERE action = 'cleanup_epi_data' AND age_group = ? AND fiscal_year = ?`,
    ).bind(age_group, fiscal_year),
  ]);
  const rows = found!.results as (Omit<StoredEpiRecord, 'fields'> & { fields: string })[];
  return c.json<EpiRecordsAnswer>({
    records: rows.map((row) => ({ ...row, fields: JSON.parse(row.fields) })),
    as_of: (imported!.results[0] as { as_of: string | null }).as_of,
  });
});
