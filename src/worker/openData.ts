import { type OpenDataAnswer, openDataTableSchema } from '@shared/openData';
import { Hono } from 'hono';
import { yearOf } from './address';
import type { AppEnv } from './env';
import { selectableFiscalYears } from './fiscalYears';

/**
 * Aggregate HDC OpenData from the cache. Public, as on the GAS backend (ADR-0014). A request never reaches
 * MOPH: only the sync does (openDataSync.ts).
 */
export const openData = new Hono<AppEnv>();

openData.get('/:fiscalYear/:table', async (c) => {
  const fiscalYear = yearOf(c);
  const table = openDataTableSchema.safeParse(c.req.param('table'));
  if (
    !fiscalYear.success ||
    !table.success ||
    !(await selectableFiscalYears(c.env.DB)).includes(fiscalYear.data)
  ) {
    return c.json(
      {
        error: {
          code: 'INVALID_OPENDATA_REQUEST',
          message: 'No such OpenData set or Fiscal Year.',
        },
      },
      400,
    );
  }
  const { results } = await c.env.DB.prepare(
    'SELECT raw_json FROM opendata_cache WHERE table_name = ? AND fiscal_year = ? ORDER BY id',
  )
    .bind(table.data, fiscalYear.data)
    .all<{ raw_json: string }>();
  return c.json<OpenDataAnswer>({ records: results.map((row) => JSON.parse(row.raw_json)) });
});
