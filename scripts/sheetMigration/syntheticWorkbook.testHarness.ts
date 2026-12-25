import * as XLSX from 'xlsx';

/** The spreadsheet of the old app as Google Sheets exports it, with synthetic people only. */

type Cell = string | number | boolean | XLSX.CellObject;
export type SheetRows = Record<string, Cell>[];
export type Sheets = Record<string, SheetRows>;

/** A date cell. `time` is Thai time, as in the spreadsheet. */
export const dateCell = (day: string, time = '00:00:00.000'): XLSX.CellObject => ({
  t: 'n',
  v: (Date.parse(`${day}T${time}Z`) - Date.UTC(1899, 11, 30)) / 86_400_000,
  z: time.startsWith('00:00') ? 'yyyy\\-mm\\-dd' : 'yyyy\\-mm\\-dd\\ h:mm:ss',
});

export const FINISHED = 'batch-finished';
export const UNDONE = 'batch-undone';
export const STUCK = 'batch-stuck';
export const UNCONFIRMED = 'batch-unconfirmed';
export const UNRECORDED = 'batch-unrecorded';
/** From before the old app had receipts. */
export const OLDEST = 'batch-oldest';

const SUMMARY = JSON.stringify({ total: 2, view2Coverage: 50.0, view2Passed: 1, note: 'เดิม' });

const part = (inserted: number, updated: number) => ({
  index: 0,
  fingerprint: 'synthetic',
  audit: { userId: 'user-1', email: 'admin@example.test', inserted, updated },
});

const receipt = (batch_id: string, status: string, changes: Record<string, Cell> = {}) => ({
  batch_id,
  target_table: 'Epi_1_Year',
  fiscal_year: '2569',
  mode: 'merge',
  total_chunks: 1,
  completed_chunks: JSON.stringify([part(2, 1)]),
  hoscodes: '["06422","00002"]',
  status,
  updated_at: '2026-11-20T03:00:00.000Z',
  preflight: '',
  finalize: '',
  undo: '',
  ...changes,
});

const event = (log_id: string, action: string, details: string, timestamp: Cell) => ({
  log_id,
  user_id: 'SYSTEM',
  email: 'admin@example.test',
  action,
  details,
  timestamp,
});

const child = (pid: string, changes: Record<string, Cell> = {}) => ({
  hoscode: '06422',
  hosname: 'รพ.สต. จำลอง',
  pid,
  cid: `00000000${pid.padStart(5, '0')}`,
  name: `เด็กจำลอง${pid}`,
  lname: "O'จำลอง",
  sex: '1',
  birth: dateCell('2024-10-31'),
  check_vhid: '54060101',
  bcg_date: '2024-11-01',
  bcg_hospcode: '00002',
  dtp1_date: '2024-12-30T17:00:00.000Z',
  mmr1_date: '',
  result: 'ผ่าน',
  addr: '1 หมู่ 1',
  source_columns: '["hoscode","pid","mmr1_date","bcg_date"]',
  batch_id: FINISHED,
  fiscal_year: '2569',
  last_seen_batch: FINISHED,
  is_active: true,
  deactivated_by_batch: '',
  ai_analysis: '',
  ai_analyzed_at: '',
  ...changes,
});

const rule = (rule_id: string, changes: Record<string, Cell> = {}) => ({
  rule_id,
  fiscal_year: 2569,
  age_group: '1yr',
  view_type: 1,
  vaccine_group: 'BCG',
  display_name: 'BCG',
  hdc_code: '010',
  required_fields: '["bcg_date"]',
  logic_type: 'ALL',
  branch_alt_fields: '[]',
  is_required_for_v2: true,
  is_active: 'TRUE',
  target_age_months: 0,
  note: '',
  updated_at: '2026-11-15T01:00:00.000Z',
  updated_by: 'admin@example.test',
  date_checks: '',
  metric_key: `key-${rule_id}`,
  born_on_or_after: '',
  born_before: '',
  ...changes,
});

export function syntheticSheets(): Sheets {
  return {
    Users: [
      {
        id: 'user-1',
        google_id: '000000000000000000001',
        email: 'admin@example.test',
        name: 'ผู้ดูแลจำลอง',
        hoscode: '00588',
        role: 'superadmin',
        status: 'approved',
        created_at: dateCell('2026-07-19', '05:49:04.250'),
        last_login: '',
      },
    ],
    facilities: [
      { hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: true },
      { hoscode: '00002', hosname: 'รพ.สต. จำลองสอง', is_active: '' },
    ],
    audit_logs: [
      event('log-1', 'login', '=1+1', '2026-11-20T04:00:00.1Z'),
      event(
        'log-2',
        'cleanup_epi_data',
        `Batch ${FINISHED}: 1 deactivated (sync).`,
        '2026-11-19T02:00:00.000Z',
      ),
      event(
        'log-3',
        'undo_epi_import',
        `Batch ${UNDONE} [Epi_1_Year FY 2569 merge]: deactivated 2`,
        '2026-11-21T01:00:00.000Z',
      ),
      event(
        'log-4',
        'cleanup_epi_data',
        `Deactivated 0 records for batch ${OLDEST}. Touched hoscodes: 06422`,
        '2026-08-01T01:00:00.000Z',
      ),
      event(
        'log-5',
        'cleanup_epi_data',
        'Batch batch-forgotten: 0 deactivated (merge).',
        '2026-08-02T01:00:00.000Z',
      ),
    ],
    configs_system: [
      { config_key: 'target_q1', config_value: '25', description: 'ไตรมาส 1' },
      { config_key: ' target_view2_q4_2569 ', config_value: 90.5, description: '' },
      { config_key: 'target_Hep_B_q2_2569', config_value: '80', description: '' },
      { config_key: 'target_q2', config_value: '', description: '' },
      { config_key: 'target_Q3', config_value: '1', description: '' },
      { config_key: 'app_name', config_value: 'EPI', description: '' },
    ],
    sessions: [{ session_id: 'session-1', user_id: 'user-1', token: 'synthetic-token' }],
    vaccine_rules: [
      rule('rule-b'),
      rule('rule-a', {
        display_name: 'BCG 2',
        metric_key: '',
        is_active: false,
        target_age_months: '',
        date_checks:
          '{"before_birth":true,"allow_on_birth":true,"same_day_pairs":[],"ordered_pairs":[]}',
        born_on_or_after: dateCell('2024-10-01'),
      }),
    ],
    Epi_1_Year: [
      child('00001'),
      child('00002', {
        is_active: false,
        deactivated_by_batch: FINISHED,
        ai_analysis: 'ความเห็นจำลอง',
        source_columns: '',
      }),
    ],
    Epi_2_Year: [child('00003', { batch_id: OLDEST, last_seen_batch: OLDEST })],
    Epi_3_Year: [],
    Epi_5_Year: [child('00004', { hib1_hospcode: '00588', batch_id: '', last_seen_batch: '' })],
    epi_import_batches: [
      receipt(UNRECORDED, 'complete', { completed_chunks: '[{"index":0,"fingerprint":"x"}]' }),
      receipt(UNDONE, 'undone', {
        finalize: '{"at":"2026-11-18T01:00:00.000Z","deactivated":0,"deactivationRecorded":true}',
        undo: '{"by":"admin@example.test"}',
      }),
      receipt(STUCK, 'uploading', { completed_chunks: '[]' }),
      receipt(FINISHED, 'complete', {
        mode: 'sync',
        completed_chunks: JSON.stringify([part(2, 1), part(0, 3)]),
      }),
      receipt(UNCONFIRMED, 'preflight', { completed_chunks: '[]', preflight: '{"rows":2}' }),
    ],
    Dashboard_Summaries: [
      ...['Epi_1_Year_2569_all', 'Epi_1_Year_2569_1', 'Epi_1_Year_2569', 'Epi_2_Year_2568'],
      ...['Epi_3_Year_2569_all', 'Epi_3_Year_2569'],
    ].map((id) => ({
      id,
      targetTable: id.slice(0, 10),
      fiscalYear: 2569,
      summaryData: id === 'Epi_3_Year_2569_all' ? '{}' : SUMMARY,
      updated_at: dateCell('2026-11-19', '09:00:01.500'),
    })),
    opendata_cache: [
      {
        sync_id: '',
        table_name: 's_epi1',
        fiscal_year: '2569',
        hospcode: '06422',
        areacode: '54060100',
        raw_json: '{"hospcode":"06422","target":"10"}',
        updated_at: '',
      },
    ],
  };
}

export function xlsxOf(sheets: Sheets): Buffer {
  const headersOf = (rows: SheetRows) => [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const headers = headersOf(rows.length ? rows : sheets.Epi_1_Year!);
    const sheet = XLSX.utils.aoa_to_sheet([
      headers,
      ...rows.map((row) => headers.map((header) => row[header] ?? null)),
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
