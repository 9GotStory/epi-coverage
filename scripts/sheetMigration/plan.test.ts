// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { rejectedRows } from './database';
import { planMigration } from './plan';
import {
  dateCell,
  FINISHED,
  STUCK,
  type Sheets,
  syntheticSheets,
  UNCONFIRMED,
  UNDONE,
  UNRECORDED,
  xlsxOf,
} from './syntheticWorkbook.testHarness';

const planOf = (change: (sheets: Sheets) => void = () => {}) => {
  const sheets = syntheticSheets();
  change(sheets);
  return planMigration(xlsxOf(sheets));
};

/** The planned rows of a table, as objects. */
function rowsOf(table: string, change?: (sheets: Sheets) => void) {
  const { plan, problems } = planOf(change);
  expect(problems).toEqual([]);
  expect(rejectedRows(plan)).toEqual([]);
  const { columns, rows } = plan.tables.find(({ name }) => name === table)!;
  return rows.map(({ values }) =>
    Object.fromEntries(columns.map((column, index) => [column, values[index]])),
  );
}

describe('the migration plan', () => {
  it('keeps codes as text and turns date cells into Thai time', () => {
    expect(rowsOf('users')).toEqual([
      {
        id: 'user-1',
        google_id: '000000000000000000001',
        email: 'admin@example.test',
        name: 'ผู้ดูแลจำลอง',
        hoscode: '00588',
        role: 'superadmin',
        status: 'approved',
        created_at: '2026-07-18T22:49:04.250Z',
        last_login: null,
      },
    ]);
    expect(rowsOf('facilities')).toEqual([
      { hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: 1 },
      { hoscode: '00002', hosname: 'รพ.สต. จำลองสอง', is_active: 0 },
    ]);
  });

  it('normalises the dates of a child and keeps the evidence of its columns', () => {
    const [first, second] = rowsOf('epi_records');
    expect(first).toMatchObject({
      age_group: '1yr',
      fiscal_year: 2569,
      hoscode: '06422',
      pid: '00001',
      birth: '2024-10-31',
      is_active: 1,
      deactivated_by_batch: null,
    });
    expect(JSON.parse(String(first!.fields))).toEqual({
      hosname: 'รพ.สต. จำลอง',
      name: 'เด็กจำลอง00001',
      lname: "O'จำลอง",
      bcg_date: '2024-11-01',
      bcg_hospcode: '00002',
      dtp1_date: '2024-12-31',
      mmr1_date: '',
      result: 'ผ่าน',
      addr: '1 หมู่ 1',
    });
    // Without source_columns, a blank cell is no evidence. AI values never move.
    expect(JSON.parse(String(second!.fields))).not.toHaveProperty('mmr1_date');
    expect(String(second!.fields)).not.toContain('ความเห็นจำลอง');
    expect(second).toMatchObject({ is_active: 0, deactivated_by_batch: FINISHED });
  });

  it('keeps every Audit Log event, its exact time and the order, and scopes the finalized Batches', () => {
    expect(
      rowsOf('audit_logs').map((row) => [
        row.log_id,
        row.timestamp,
        row.age_group,
        row.fiscal_year,
      ]),
    ).toEqual([
      ['log-1', '2026-11-20T04:00:00.1Z', null, null],
      ['log-2', '2026-11-19T02:00:00.000Z', '1yr', 2569],
      ['log-3', '2026-11-21T01:00:00.000Z', null, null],
      ['log-4', '2026-08-01T01:00:00.000Z', '2yr', 2569],
      ['log-5', '2026-08-02T01:00:00.000Z', null, null],
    ]);
    expect(rowsOf('audit_logs')[0]!.details).toBe('=1+1');
  });

  it('splits the keys of Coverage Goals into columns', () => {
    expect(rowsOf('coverage_goals').map((row) => Object.values(row))).toEqual([
      [null, 1, null, null, 25, 'ไตรมาส 1'],
      [2569, 4, 2, null, 90.5, null],
      [2569, 2, null, 'Hep_B', 80, null],
    ]);
  });

  it('keeps the order of Vaccine Rules and fills a blank metric key with the rule_id', () => {
    const [first, second] = rowsOf('vaccine_rules');
    expect(first).toMatchObject({
      ...{ rule_id: 'rule-b', hdc_code: '010', metric_key: 'key-rule-b', target_age_months: 0 },
      ...{ is_active: 1, date_checks: null, born_on_or_after: null },
    });
    expect(second).toMatchObject({
      ...{ rule_id: 'rule-a', metric_key: 'rule-a', target_age_months: null, is_active: 0 },
      ...{ born_on_or_after: '2024-10-01', born_before: null },
    });
  });

  it('makes Batches of the completed receipts only, and keeps the others as history', () => {
    expect(rowsOf('import_batches')).toEqual([
      expect.objectContaining({
        ...{ batch_id: UNDONE, sequence: 1, inserted: 2, updated: 1, deactivated: 0 },
        ...{ imported_at: '2026-11-18T01:00:00.000Z', undone_at: '2026-11-21T01:00:00.000Z' },
      }),
      expect.objectContaining({
        ...{ batch_id: FINISHED, sequence: 2, mode: 'sync', inserted: 2, updated: 4 },
        ...{ deactivated: 1, imported_by: 'admin@example.test', undone_at: null },
        ...{ imported_at: '2026-11-19T02:00:00.000Z', hoscodes: '["06422","00002"]' },
      }),
    ]);
    expect(rowsOf('legacy_import_receipts').map((row) => [row.batch_id, row.status])).toEqual([
      [UNRECORDED, 'complete'],
      [STUCK, 'uploading'],
      [UNCONFIRMED, 'preflight'],
    ]);
  });

  it('copies Dashboard Summaries unchanged, and an old one only where there is no newer one', () => {
    const summary = '{"total":2,"view2Coverage":50,"view2Passed":1,"note":"เดิม"}';
    const computed_at = '2026-11-19T02:00:01.500Z';
    expect(rowsOf('dashboard_summaries')).toEqual([
      { age_group: '1yr', fiscal_year: 2569, period: 'all', summary, computed_at },
      { age_group: '1yr', fiscal_year: 2569, period: '1', summary, computed_at },
      { age_group: '2yr', fiscal_year: 2568, period: 'all', summary, computed_at },
    ]);
  });

  it('accounts for every row of every sheet', () => {
    const { plan } = planOf();
    for (const { rows, migrated, leftBehind } of plan.sheets)
      expect(migrated + [...leftBehind.values()].reduce((sum, count) => sum + count, 0)).toBe(rows);
    const { migrated, rows } = plan.sheets.find(({ sheet }) => sheet === 'sessions')!;
    expect([rows, migrated]).toEqual([1, 0]);
    expect(plan.tables.map(({ name }) => name)).not.toContain('sessions');
  });

  const set =
    (sheet: string, column: string, value: Sheets[string][number][string], row = 0) =>
    (sheets: Sheets) => {
      sheets[sheet]![row]![column] = value;
    };

  it.each([
    ['a Facility Code as a number', set('Epi_1_Year', 'hoscode', 6422), 'hoscode', 'leading zero'],
    [
      'a dose code without its zero',
      set('Epi_1_Year', 'bcg_hospcode', '2'),
      'bcg_hospcode',
      'zero',
    ],
    ['a User code without its zero', set('Users', 'hoscode', 588), 'hoscode', 'leading zero'],
    [
      'a receipt code without its zero',
      set('epi_import_batches', 'hoscodes', '["6422"]'),
      'hoscodes',
      'zero',
    ],
    ['a date that became a number', set('Epi_1_Year', 'birth', 45596), 'birth', 'did not survive'],
    ['a date in another form', set('Epi_1_Year', 'bcg_date', '1/11/2567'), 'bcg_date', 'survive'],
    [
      'a day that does not exist',
      set('Epi_1_Year', 'bcg_date', '2024-02-30'),
      'bcg_date',
      'survive',
    ],
    [
      'a time that became a number',
      set('audit_logs', 'timestamp', 46000.5),
      'timestamp',
      'survive',
    ],
    ['an id that is no longer exact', set('Users', 'google_id', 1e20), 'google_id', 'too long'],
    [
      'text that became a date',
      set('Epi_1_Year', 'addr', dateCell('2024-01-02')),
      'addr',
      'is a date',
    ],
    ['an unfinished Import Undo', set('epi_import_batches', 'status', 'undoing'), 'status', 'Undo'],
    [
      'a metric key used twice',
      set('vaccine_rules', 'metric_key', 'key-rule-b', 1),
      'metric_key',
      'same',
    ],
    ['a metric key as a number', set('vaccine_rules', 'metric_key', 12), 'metric_key', 'number'],
    [
      'a fractional Target Age',
      set('vaccine_rules', 'target_age_months', 1.5),
      'target_age_months',
      'not one',
    ],
    [
      'a goal that is no number',
      set('configs_system', 'config_value', '80%'),
      'config_value',
      'target_q1',
    ],
    [
      'text of the most characters a cell can have',
      set('audit_logs', 'details', 'x'.repeat(32_767)),
      'details',
      'cut off',
    ],
    ['a goal above 100', set('configs_system', 'config_value', 101), 'config_value', 'target_q1'],
    ['a record without a year', set('Epi_1_Year', 'fiscal_year', ''), 'fiscal_year', 'blank'],
  ])('stops for %s', (_, change, column, reason) => {
    const { problems } = planOf(change);
    expect(problems).toEqual([expect.objectContaining({ column })]);
    expect(problems[0]!.reason).toContain(reason);
    expect(problems[0]!.row).toBeGreaterThan(1);
  });

  it('stops for a missing sheet and for a missing metric_key column', () => {
    const { problems } = planOf((sheets) => {
      delete sheets.Users;
      for (const row of sheets.vaccine_rules!) delete row.metric_key;
    });
    expect(problems).toEqual([
      { sheet: 'Users', reason: expect.stringContaining('no such sheet') },
      { sheet: 'vaccine_rules', column: 'metric_key', reason: 'the column is missing' },
    ]);
  });

  it.each([
    [
      'the same child twice',
      (sheets: Sheets) => sheets.Epi_1_Year!.push(sheets.Epi_1_Year![0]!),
      { sheet: 'Epi_1_Year', row: 4 },
    ],
    [
      'two active rules of one name',
      (sheets: Sheets) => {
        Object.assign(sheets.vaccine_rules![1]!, { display_name: 'BCG ', is_active: true });
      },
      { sheet: 'vaccine_rules', row: 3 },
    ],
  ])('lets the rules of D1 refuse %s, without its values', (_, change, place) => {
    const { plan, problems } = planOf(change);
    expect(problems).toEqual([]);
    const rejected = rejectedRows(plan);
    expect(rejected).toEqual([expect.objectContaining(place)]);
    expect(rejected[0]!.reason).toMatch(/UNIQUE/);
    expect(JSON.stringify(rejected)).not.toMatch(/จำลอง|00001/);
  });

  it('refuses a row that is too long for one statement', () => {
    const { plan } = planOf((sheets) => {
      sheets.opendata_cache![0]!.raw_json = JSON.stringify({ text: 'ก'.repeat(32_000) });
      sheets.audit_logs![0]!.details = 'ก'.repeat(32_700);
      sheets.audit_logs![0]!.email = 'ก'.repeat(2_000);
    });
    expect(rejectedRows(plan)).toEqual([
      expect.objectContaining({
        sheet: 'audit_logs',
        row: 2,
        reason: expect.stringMatching(/long/),
      }),
    ]);
  });
});
