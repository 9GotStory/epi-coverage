import { dashboardSummarySchema } from '../../src/shared/dashboardSummaries.ts';
import { AGE_OF, hdcSourceFields } from '../../src/shared/vaccine/hdcSourceFields.ts';
import { type RuleAgeGroup, vaccineRuleSchema } from '../../src/shared/vaccineRules.ts';
import { hasLostZero, LOST_ZERO, type Problem, type Row, Workbook } from './workbook.ts';

/** Turns the exported spreadsheet into the rows of D1 (docs/schema.md). It reads one file and nothing else. */

export type SqlValue = string | number | null;

export interface PlannedRow {
  values: SqlValue[];
  /** The row of the sheet that it comes from. */
  source: { sheet: string; row: number };
}

export interface PlannedTable {
  name: string;
  columns: string[];
  /** In the order in which they are written, which is that of the sheet. */
  rows: PlannedRow[];
}

export interface SheetCount {
  sheet: string;
  rows: number;
  migrated: number;
  /** Why the other rows are not migrated, with how many there are of each. */
  leftBehind: Map<string, number>;
}

export interface Plan {
  tables: PlannedTable[];
  sheets: SheetCount[];
  notes: string[];
}

const AGE_GROUP_OF_SHEET: Record<string, RuleAgeGroup> = {
  Epi_1_Year: '1yr',
  Epi_2_Year: '2yr',
  Epi_3_Year: '3yr',
  Epi_5_Year: '5yr',
};

/** Columns of `epi_records` of their own; every other source column goes into `fields`. */
const IDENTITY = ['hoscode', 'pid', 'cid', 'sex', 'birth', 'check_vhid'];

const RECEIPT_COLUMNS = [
  ...['batch_id', 'target_table', 'fiscal_year', 'mode', 'total_chunks', 'completed_chunks'],
  ...['hoscodes', 'status', 'updated_at', 'preflight', 'finalize', 'undo'],
];

/** The `cleanup_epi_data` event of a Batch. */
type FinalizeEvent = { details: string; email: string; timestamp: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

class Planner {
  readonly workbook: Workbook;
  readonly tables = new Map<string, PlannedTable>();
  readonly sheets = new Map<string, SheetCount>();

  constructor(file: Uint8Array) {
    this.workbook = new Workbook(file);
  }

  table(name: string, columns: string[]) {
    const table: PlannedTable = this.tables.get(name) ?? { name, columns, rows: [] };
    this.tables.set(name, table);
    return (row: Row, values: Record<string, SqlValue>) => {
      this.count(row.sheet).migrated++;
      table.rows.push({
        values: columns.map((column) => values[column] ?? null),
        source: { sheet: row.sheet, row: row.number },
      });
    };
  }

  count(sheet: string) {
    const count = this.sheets.get(sheet) ?? { sheet, rows: 0, migrated: 0, leftBehind: new Map() };
    this.sheets.set(sheet, count);
    return count;
  }

  leaveBehind(row: Row, reason: string) {
    const { leftBehind } = this.count(row.sheet);
    leftBehind.set(reason, (leftBehind.get(reason) ?? 0) + 1);
  }

  open(...[name, ...rest]: Parameters<Workbook['sheet']>) {
    const sheet = this.workbook.sheet(name, ...rest);
    this.count(name).rows = sheet.rows.length;
    return sheet;
  }

  users() {
    const columns = ['id', 'google_id', 'email', 'name', 'hoscode', 'role', 'status', 'created_at'];
    const add = this.table('users', [...columns, 'last_login']);
    for (const row of this.open('Users', columns, ['last_login']).rows) {
      add(row, {
        id: row.required('id'),
        google_id: row.required('google_id'),
        email: row.text('email'),
        name: row.text('name'),
        hoscode: row.facilityCode('hoscode'),
        role: row.text('role'),
        status: row.text('status'),
        created_at: row.requiredInstant('created_at'),
        last_login: row.instant('last_login') || null,
      });
    }
  }

  facilities() {
    const columns = ['hoscode', 'hosname', 'is_active'];
    const add = this.table('facilities', columns);
    for (const row of this.open('facilities', columns).rows) {
      add(row, {
        hoscode: row.isBlank('hoscode') ? row.required('hoscode') : row.facilityCode('hoscode'),
        hosname: row.text('hosname'),
        is_active: row.flag('is_active'),
      });
    }
  }

  coverageGoals() {
    const add = this.table('coverage_goals', [
      ...['fiscal_year', 'quarter', 'view', 'vaccine_group', 'percent', 'description'],
    ]);
    const { rows } = this.open('configs_system', ['config_key', 'config_value'], ['description']);
    for (const row of rows) {
      const key = row.text('config_key').trim(); // as the old app reads it
      const parts = /^target_(?:view([12])_|(.+)_)?q([1-4])(?:_(\d{4}))?$/.exec(key);
      if (!parts) {
        this.leaveBehind(row, 'not a Coverage Goal: no code reads this key');
        if (key.startsWith('target_'))
          this.workbook.notes.push(
            `configs_system: row ${row.number} begins like a Coverage Goal but is not one. It is not migrated.`,
          );
        continue;
      }
      if (row.isBlank('config_value')) {
        this.leaveBehind(row, 'a Coverage Goal without a value');
        continue;
      }
      const value = row.text('config_value').trim();
      const percent = value === '' ? NaN : Number(value);
      if (!(percent >= 0 && percent <= 100)) {
        row.problem('config_value', `the goal ${key} is not a number from 0 to 100`);
        continue;
      }
      const [, view, vaccineGroup, quarter, fiscalYear] = parts;
      add(row, {
        fiscal_year: fiscalYear ? Number(fiscalYear) : null,
        quarter: Number(quarter),
        view: view ? Number(view) : null,
        vaccine_group: vaccineGroup ?? null,
        percent,
        description: row.text('description') || null,
      });
    }
  }

  vaccineRules() {
    const columns = [
      ...['rule_id', 'fiscal_year', 'age_group', 'view_type', 'vaccine_group', 'display_name'],
      ...['hdc_code', 'required_fields', 'logic_type', 'branch_alt_fields', 'is_required_for_v2'],
      ...['is_active', 'target_age_months', 'note', 'updated_at', 'updated_by', 'metric_key'],
    ];
    const later = ['date_checks', 'born_on_or_after', 'born_before'];
    const add = this.table('vaccine_rules', [...columns, ...later]);
    const ownerOf = new Map<string, number>();
    let filled = 0;
    for (const row of this.open('vaccine_rules', columns, later).rows) {
      const rule_id = row.required('rule_id');
      if (row.isBlank('metric_key')) filled++;
      else if (row.isNumber('metric_key'))
        row.problem('metric_key', 'the metric key is a number, but should be text');
      const values = {
        rule_id,
        fiscal_year: row.fiscalYear('fiscal_year'),
        age_group: row.required('age_group'),
        view_type: Number(row.required('view_type')),
        vaccine_group: row.required('vaccine_group'),
        display_name: row.required('display_name'),
        hdc_code: row.text('hdc_code'),
        required_fields: row.required('required_fields'),
        logic_type: row.required('logic_type'),
        branch_alt_fields: row.text('branch_alt_fields') || '[]',
        is_required_for_v2: row.flag('is_required_for_v2'),
        is_active: row.flag('is_active'),
        target_age_months: row.isBlank('target_age_months')
          ? null
          : Number(row.text('target_age_months')),
        note: row.text('note'),
        // Unknown for a rule that staff typed into the sheet
        updated_at: row.instant('updated_at'),
        updated_by: row.text('updated_by'),
        metric_key: row.text('metric_key') || rule_id,
        date_checks: row.text('date_checks') || null,
        born_on_or_after: row.day('born_on_or_after') || null,
        born_before: row.day('born_before') || null,
      };
      if (/^\d{1,2}$/.test(values.hdc_code))
        row.problem('hdc_code', 'the HDC code lost a leading zero');

      const scope = [values.fiscal_year, values.age_group, values.view_type, values.metric_key];
      const owner = ownerOf.get(JSON.stringify(scope));
      if (owner !== undefined)
        row.problem('metric_key', `row ${owner} has the same metric key in the same scope`);
      else ownerOf.set(JSON.stringify(scope), row.number);

      this.checkRule(row, values);
      add(row, values);
    }
    if (filled)
      this.workbook.notes.push(
        `vaccine_rules: rules without a metric key: ${filled}. Each gets its own rule_id, which is what the old app reads for it.`,
      );
  }

  /** One rule that the app cannot read makes it refuse all rules of the Age Group. */
  checkRule(row: Row, values: Record<string, SqlValue>) {
    const parsed: Record<string, unknown> = {
      ...values,
      is_required_for_v2: values.is_required_for_v2 === 1,
      is_active: values.is_active === 1,
      target_age_months: values.target_age_months ?? undefined,
      born_on_or_after: values.born_on_or_after ?? '',
      born_before: values.born_before ?? '',
      date_checks: values.date_checks === null ? undefined : row.json('date_checks'),
      required_fields: values.required_fields ? row.json('required_fields') : [],
      branch_alt_fields: row.isBlank('branch_alt_fields') ? [] : row.json('branch_alt_fields'),
    };
    const { error } = vaccineRuleSchema.safeParse(parsed);
    for (const column of new Set(error?.issues.map(({ path }) => String(path[0]))))
      // A blank cell and invalid JSON are problems already
      if (parsed[column] !== undefined && parsed[column] !== '')
        row.problem(column, 'the value is not one that a Vaccine Rule may have');
  }

  /** Returns the scopes in which each Batch wrote records: always one, unless the sheet was edited by hand. */
  epiRecords() {
    const add = this.table('epi_records', [
      ...['age_group', 'fiscal_year', ...IDENTITY, 'fields', 'is_active', 'batch_id'],
      ...['last_seen_batch', 'deactivated_by_batch'],
    ]);
    const scopes = new Map<string, Set<string>>();
    for (const [sheet, age_group] of Object.entries(AGE_GROUP_OF_SHEET)) {
      const fieldColumns = hdcSourceFields(AGE_OF[age_group]).filter(
        (column) => !IDENTITY.includes(column),
      );
      const system = ['batch_id', 'fiscal_year', 'last_seen_batch', 'is_active'];
      const ai = ['ai_analysis', 'ai_analyzed_at'];
      const { rows } = this.open(
        sheet,
        [...IDENTITY, ...system],
        [...fieldColumns, ...ai, 'source_columns', 'deactivated_by_batch'],
        true,
      );
      let numericPids = 0;
      let aiValues = 0;
      for (const row of rows) {
        if (row.isNumber('pid')) numericPids++;
        aiValues += ai.filter((column) => !row.isBlank(column)).length;
        const cid = row.text('cid');
        if (row.isNumber('cid') && cid.length < 13)
          row.problem('cid', 'the cell is a number and lost its leading zeroes');

        const listed = row.isBlank('source_columns') ? [] : row.json('source_columns');
        if (listed !== undefined && !Array.isArray(listed))
          row.problem('source_columns', 'this is not a list');
        const evidence = new Set(Array.isArray(listed) ? listed : []);
        const fields: Record<string, string> = {};
        for (const column of fieldColumns) {
          // A key says that a file had the column; a blank cell alone does not (docs/schema.md §2.1)
          if (row.isBlank(column) && !evidence.has(column)) continue;
          if (column.endsWith('_date')) fields[column] = row.day(column);
          else if (/_(hospcode|input_hosp)$/.test(column))
            fields[column] = row.facilityCode(column);
          else fields[column] = row.text(column);
        }

        const is_active = row.flag('is_active');
        const values = {
          age_group,
          fiscal_year: row.fiscalYear('fiscal_year'),
          hoscode: row.isBlank('hoscode') ? row.required('hoscode') : row.facilityCode('hoscode'),
          pid: row.text('pid'),
          cid,
          sex: row.text('sex'),
          birth: row.isBlank('birth') ? row.required('birth') : row.day('birth'),
          check_vhid: row.text('check_vhid'),
          fields: JSON.stringify(fields),
          is_active,
          batch_id: row.text('batch_id'),
          last_seen_batch: row.text('last_seen_batch'),
          deactivated_by_batch: is_active ? null : row.text('deactivated_by_batch') || null,
        };
        add(row, values);
        for (const batch of [values.batch_id, values.last_seen_batch])
          if (batch)
            scopes.set(
              batch,
              (scopes.get(batch) ?? new Set()).add(JSON.stringify([age_group, values.fiscal_year])),
            );
      }
      if (numericPids)
        this.workbook.notes.push(
          `${sheet}: PIDs that are numbers in the sheet: ${numericPids}. If one had leading zeroes, the old app lost them already.`,
        );
      if (aiValues)
        this.workbook.notes.push(`${sheet}: AI values left behind, as decided: ${aiValues}.`);
    }
    return scopes;
  }

  /** The Audit Log and the Batches, which complete each other. */
  auditLogAndBatches(scopesOfRecords: Map<string, Set<string>>) {
    const auditColumns = ['log_id', 'user_id', 'email', 'action', 'details', 'timestamp'];
    const events = this.open('audit_logs', auditColumns).rows.map((row) => {
      const event = {
        log_id: row.required('log_id'),
        user_id: row.text('user_id'),
        email: row.text('email'),
        action: row.text('action'),
        details: row.text('details'),
        timestamp: row.requiredInstant('timestamp'),
      };
      // The older of the two texts is from before there were receipts
      const finalized =
        event.action === 'cleanup_epi_data'
          ? (/^Batch ([^:]+):/.exec(event.details) ??
            /for batch (\S+?)\. Touched/.exec(event.details))
          : null;
      return { row, event, finalizedBatch: finalized?.[1] };
    });
    const { rows: receipts } = this.open(
      'epi_import_batches',
      RECEIPT_COLUMNS.slice(0, 9),
      RECEIPT_COLUMNS.slice(9),
      true,
    );

    const finalized = new Map<string, FinalizeEvent>();
    const undone = new Map<string, string>();
    for (const { event, finalizedBatch } of events) {
      if (finalizedBatch) finalized.set(finalizedBatch, event);
      const undo = event.action === 'undo_epi_import' && /^Batch (\S+) \[/.exec(event.details);
      if (undo) undone.set(undo[1]!, event.timestamp);
    }

    const scopeOfReceipt = new Map<string, string>();
    for (const row of receipts) {
      const ageGroup = AGE_GROUP_OF_SHEET[row.text('target_table')];
      if (ageGroup)
        scopeOfReceipt.set(
          row.text('batch_id'),
          JSON.stringify([ageGroup, Number(row.text('fiscal_year'))]),
        );
    }

    const addEvent = this.table('audit_logs', [
      ...auditColumns,
      ...['ip_address', 'user_agent', 'age_group', 'fiscal_year'],
    ]);
    let withoutScope = 0;
    for (const { row, event, finalizedBatch } of events) {
      const written = [...(scopesOfRecords.get(finalizedBatch ?? '') ?? [])];
      const scope =
        scopeOfReceipt.get(finalizedBatch ?? '') ?? (written.length === 1 ? written[0] : undefined);
      if (event.action === 'cleanup_epi_data' && !scope) withoutScope++;
      const [age_group, fiscal_year] = scope ? (JSON.parse(scope) as [string, number]) : [];
      addEvent(row, { ...event, age_group: age_group ?? null, fiscal_year: fiscal_year ?? null });
    }
    if (withoutScope)
      this.workbook.notes.push(
        `audit_logs: cleanup_epi_data events whose Batch has no receipt and no records any more: ${withoutScope}. They are migrated, but give no As-of Date.`,
      );

    this.batches(receipts, finalized, undone);
  }

  batches(receipts: Row[], finalized: Map<string, FinalizeEvent>, undone: Map<string, string>) {
    const addBatch = this.table('import_batches', [
      ...['batch_id', 'age_group', 'fiscal_year', 'sequence', 'mode', 'fingerprint', 'hoscodes'],
      ...['inserted', 'updated', 'deactivated', 'imported_by', 'imported_at', 'undone_at'],
    ]);
    const addHistory = this.table('legacy_import_receipts', RECEIPT_COLUMNS);
    const sequences = new Map<string, number>();
    const history = new Map<string, number>();

    for (const row of receipts) {
      const batch_id = row.required('batch_id');
      const status = row.required('status');
      const updatedAt = row.instant('updated_at');
      const hoscodes = row.json('hoscodes');
      if (hoscodes !== undefined && !Array.isArray(hoscodes))
        row.problem('hoscodes', 'this is not a list');
      else if (hoscodes?.some((code) => hasLostZero(String(code))))
        row.problem('hoscodes', LOST_ZERO);
      const chunks = row.json('completed_chunks');
      const finalize = row.isBlank('finalize') ? {} : row.json('finalize');
      if (!row.isBlank('undo')) row.json('undo');
      if (!row.isBlank('preflight')) row.json('preflight');
      if (status === 'undoing')
        row.problem(
          'status',
          'an Import Undo is unfinished. Finish it in the old app, then export again',
        );
      else if (status && !['preflight', 'uploading', 'complete', 'undone'].includes(status))
        row.problem('status', 'this is not a status that a receipt can have');

      const event = finalized.get(batch_id);
      const counts = this.countsOf(chunks);
      const marker = isObject(finalize) ? finalize : {};
      const recorded = marker.deactivated ?? /: (\d+) deactivated/.exec(event?.details ?? '')?.[1];
      const deactivated = recorded === undefined ? undefined : Number(recorded);
      const importedAt = event?.timestamp || String(marker.at ?? '') || updatedAt;
      const isCompleted = status === 'complete' || status === 'undone';

      if (isCompleted && counts && deactivated !== undefined && importedAt) {
        const age_group = AGE_GROUP_OF_SHEET[row.text('target_table')];
        if (!age_group) {
          row.problem('target_table', 'this is not the sheet of an Age Group');
          continue;
        }
        const fiscal_year = row.fiscalYear('fiscal_year');
        const scope = `${age_group} ${fiscal_year}`;
        const sequence = (sequences.get(scope) ?? 0) + 1;
        sequences.set(scope, sequence);
        const actor = isObject(marker.actor) ? marker.actor.email : undefined;
        addBatch(row, {
          batch_id,
          age_group,
          fiscal_year,
          sequence,
          mode: row.text('mode'),
          // GAS had one for each part of a file, never one for the file
          fingerprint: '',
          hoscodes: row.text('hoscodes'),
          inserted: counts.inserted,
          updated: counts.updated,
          deactivated,
          imported_by: String(actor || counts.email || event?.email || 'unknown'),
          imported_at: importedAt,
          undone_at: status === 'undone' ? undone.get(batch_id) || updatedAt || null : null,
        });
      } else {
        history.set(status, (history.get(status) ?? 0) + 1);
        addHistory(
          row,
          Object.fromEntries(
            RECEIPT_COLUMNS.map((column) => [
              column,
              column === 'updated_at' ? updatedAt : row.text(column),
            ]),
          ),
        );
      }
    }
    for (const [status, count] of history)
      this.workbook.notes.push(
        ['complete', 'undone'].includes(status)
          ? `epi_import_batches: receipts with the status ${status} that never recorded how many records they changed: ${count}. They are kept as history only.`
          : `epi_import_batches: receipts stuck in ${status}: ${count}. They are kept as history and are not Batches.`,
      );
  }

  /** What the parts of the file changed together, or nothing when one of them did not record it. */
  countsOf(chunks: unknown) {
    if (!Array.isArray(chunks) || chunks.length === 0) return undefined;
    const counts = { inserted: 0, updated: 0, email: '' };
    for (const chunk of chunks) {
      const audit: unknown = isObject(chunk) ? chunk.audit : undefined;
      if (!isObject(audit)) return undefined;
      if (typeof audit.inserted !== 'number' || typeof audit.updated !== 'number') return undefined;
      counts.inserted += audit.inserted;
      counts.updated += audit.updated;
      if (audit.email) counts.email = String(audit.email);
    }
    return counts;
  }

  dashboardSummaries() {
    const add = this.table('dashboard_summaries', [
      ...['age_group', 'fiscal_year', 'period', 'summary', 'computed_at'],
    ]);
    const { rows } = this.open(
      'Dashboard_Summaries',
      ['id', 'summaryData', 'updated_at'],
      ['targetTable', 'fiscalYear'],
      true,
    );
    const ids = new Set(rows.map((row) => row.text('id')));
    for (const row of rows) {
      const id = row.text('id');
      const parts = /^(Epi_[1235]_Year)_(\d{4})(?:_(all|[1-4]))?$/.exec(id);
      if (!parts) {
        this.leaveBehind(row, 'an id that no page reads');
        continue;
      }
      const [, sheet, fiscalYear, period] = parts;
      if (!period && ids.has(`${id}_all`)) {
        this.leaveBehind(row, 'an old summary that a newer one replaced');
        continue;
      }
      const text = row.text('summaryData');
      let summary: unknown;
      try {
        summary = JSON.parse(text);
      } catch {
        // Left behind below
      }
      const numbers = ['total', 'view2Coverage', 'view2Passed'];
      if (!isObject(summary) || numbers.some((key) => typeof summary[key] !== 'number')) {
        this.leaveBehind(row, 'a summary that the old app could not show either');
        continue;
      }
      const result = dashboardSummarySchema.safeParse(summary);
      if (!result.success)
        row.problem(
          'summaryData',
          'the app cannot read this summary. Regenerate it in the old app',
        );
      const { facilityBreakdownV1 = [], facilityBreakdownV2 = [] } = result.data ?? {};
      if (
        [...facilityBreakdownV1, ...facilityBreakdownV2].some(({ hoscode }) => hasLostZero(hoscode))
      )
        row.problem('summaryData', `${LOST_ZERO}. Regenerate the summary in the old app`);
      add(row, {
        age_group: AGE_GROUP_OF_SHEET[sheet!]!,
        fiscal_year: Number(fiscalYear),
        period: period ?? 'all',
        summary: text,
        computed_at: row.requiredInstant('updated_at'),
      });
    }
  }

  openData() {
    const columns = ['table_name', 'fiscal_year', 'hospcode', 'areacode', 'raw_json'];
    const later = ['sync_id', 'updated_at'];
    const add = this.table('opendata_cache', [...columns, ...later]);
    for (const row of this.open('opendata_cache', columns, later, true).rows) {
      add(row, {
        table_name: row.required('table_name'),
        fiscal_year: row.fiscalYear('fiscal_year'),
        hospcode: row.facilityCode('hospcode'),
        areacode: row.text('areacode'),
        raw_json: row.required('raw_json'),
        sync_id: row.text('sync_id') || null,
        updated_at: row.instant('updated_at') || null,
      });
    }
  }

  sessions() {
    const columns = ['session_id', 'user_id', 'token', 'ip_address', 'user_agent'];
    const { rows } = this.open('sessions', [], [...columns, 'expires_at', 'created_at'], true);
    for (const row of rows) this.leaveBehind(row, 'everybody signs in again');
  }
}

/** `problems` has everything that staff must correct in the spreadsheet first; the plan is then unusable. */
export function planMigration(file: Uint8Array): { plan: Plan; problems: Problem[] } {
  const planner = new Planner(file);
  planner.users();
  planner.facilities();
  planner.coverageGoals();
  planner.vaccineRules();
  planner.auditLogAndBatches(planner.epiRecords());
  planner.dashboardSummaries();
  planner.openData();
  planner.sessions();
  planner.workbook.noteOtherSheets();
  return {
    plan: {
      tables: [...planner.tables.values()],
      sheets: [...planner.sheets.values()],
      notes: planner.workbook.notes,
    },
    // A cell that is read twice is still one problem
    problems: [
      ...new Map(planner.workbook.problems.map((one) => [JSON.stringify(one), one])).values(),
    ],
  };
}
