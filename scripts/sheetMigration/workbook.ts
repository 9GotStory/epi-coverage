import * as XLSX from 'xlsx';
import { calendarDay } from '../../src/shared/vaccine/calendarDay.ts';

/**
 * Reads the spreadsheet that Google Sheets exported as `.xlsx`. A date cell is a number of days in the time of
 * the spreadsheet, which is Thai time, so nothing here may depend on the time zone of this computer.
 */

/** Where something is wrong, and what. Never the value: it may be somebody's. */
export interface Problem {
  sheet: string;
  row?: number;
  column?: string;
  reason: string;
}

const DAY_MS = 86_400_000;
const THAI_OFFSET_MS = 7 * 60 * 60 * 1000;
/** Day 0 of a spreadsheet, as Google Sheets counts. */
const DAY_ZERO = Date.UTC(1899, 11, 30);
/** Up to 1 March 1900, Excel counts a day that never was; before 2200 a date cell is not a misread number. */
const EARLIEST_DAY = 61;
const LATEST_DAY = 400_000;

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

export const LOST_ZERO = 'the Facility Code lost a leading zero';

/** Every Facility Code has at least 5 characters. */
export const hasLostZero = (code: string) => /^\d{1,4}$/.test(code);

/** The most characters that a cell of an `.xlsx` file can have. A longer text of the spreadsheet is cut there. */
const LONGEST_TEXT = 32_767;

const isBlank = (cell: XLSX.CellObject | undefined) =>
  !cell || cell.v === undefined || cell.v === null || cell.v === '';

const isDate = (cell: XLSX.CellObject) =>
  cell.t === 'n' && Boolean(XLSX.SSF.is_date(String(cell.z ?? 'General')));

/** One row of a sheet. Every reader reports what is wrong with a cell and then answers with `''`. */
export class Row {
  readonly sheet: string;
  /** As the spreadsheet counts: the header is row 1. */
  readonly number: number;
  readonly #cells: Map<string, XLSX.CellObject>;
  readonly #problems: Problem[];

  constructor(
    sheet: string,
    number: number,
    cells: Map<string, XLSX.CellObject>,
    problems: Problem[],
  ) {
    this.sheet = sheet;
    this.number = number;
    this.#cells = cells;
    this.#problems = problems;
  }

  problem(column: string, reason: string) {
    this.#problems.push({ sheet: this.sheet, row: this.number, column, reason });
    return '';
  }

  /** A column that the sheet does not have is blank in every row. */
  isBlank(column: string) {
    return isBlank(this.#cells.get(column));
  }

  isNumber(column: string) {
    return this.#cells.get(column)?.t === 'n';
  }

  text(column: string): string {
    const cell = this.#cells.get(column);
    if (isBlank(cell)) return '';
    if (cell!.t === 'e') return this.problem(column, 'the cell shows an error');
    if (isDate(cell!)) return this.problem(column, 'the cell is a date, but should be text');
    if (cell!.t === 'n' && Math.abs(cell!.v as number) > Number.MAX_SAFE_INTEGER)
      return this.problem(column, 'the cell is a number too long to be exact, but should be text');
    const text = String(cell!.v);
    if (text.length === LONGEST_TEXT)
      return this.problem(column, 'the text may have been cut off by the export');
    return text;
  }

  required(column: string): string {
    return this.isBlank(column) ? this.problem(column, 'the cell is blank') : this.text(column);
  }

  /** Only a clear TRUE counts, as when GAS reads it. */
  flag(column: string): 0 | 1 {
    return this.text(column).toUpperCase() === 'TRUE' ? 1 : 0;
  }

  facilityCode(column: string): string {
    const code = this.text(column);
    return hasLostZero(code) ? this.problem(column, LOST_ZERO) : code;
  }

  fiscalYear(column: string): number | string {
    const year = this.required(column);
    if (year === '' || /^2[5-9]\d\d$/.test(year)) return Number(year);
    return this.problem(column, 'this is not a Fiscal Year from 2500 to 2999');
  }

  /** The calendar day, as GAS gives it to a reader. A dash means that there is none and stays as it is. */
  day(column: string): string {
    const cell = this.#cells.get(column);
    if (isBlank(cell)) return '';
    if (isDate(cell!)) {
      const days = Math.floor(cell!.v as number);
      if (days >= EARLIEST_DAY && days <= LATEST_DAY)
        return new Date(DAY_ZERO + days * DAY_MS).toISOString().slice(0, 10);
    } else if (cell!.t === 's') {
      const day = calendarDay(cell!.v);
      if (day !== '') return day ?? String(cell!.v);
    }
    return this.problem(column, 'the date did not survive the export: this is not a date');
  }

  /** A moment. Text stays exactly as it is; a date cell is Thai time. */
  instant(column: string): string {
    const cell = this.#cells.get(column);
    if (isBlank(cell)) return '';
    if (isDate(cell!)) {
      const days = cell!.v as number;
      if (days >= EARLIEST_DAY && days <= LATEST_DAY)
        return new Date(DAY_ZERO + Math.round(days * DAY_MS) - THAI_OFFSET_MS).toISOString();
    } else if (cell!.t === 's') {
      const text = String(cell!.v);
      if (INSTANT.test(text) && !Number.isNaN(Date.parse(text))) return text;
    }
    return this.problem(
      column,
      'the time did not survive the export: this is not a date with a time',
    );
  }

  requiredInstant(column: string): string {
    return this.isBlank(column) ? this.problem(column, 'the cell is blank') : this.instant(column);
  }

  /** What a cell of JSON holds, or `undefined` after a problem. */
  json(column: string): unknown {
    try {
      return JSON.parse(this.text(column));
    } catch {
      this.problem(column, 'this is not valid JSON');
      return undefined;
    }
  }
}

export interface Sheet {
  exists: boolean;
  rows: Row[];
  hasColumn: (column: string) => boolean;
}

export class Workbook {
  readonly problems: Problem[] = [];
  /** What the operator should know and nothing has to stop for. */
  readonly notes: string[] = [];
  readonly #workbook: XLSX.WorkBook;
  readonly #opened = new Set<string>();

  constructor(file: Uint8Array) {
    this.#workbook = XLSX.read(file, { cellNF: true, cellText: false, cellHTML: false });
    if (this.#workbook.Workbook?.WBProps?.date1904)
      this.problems.push({
        sheet: 'the whole file',
        reason: 'it counts dates from 1904, which a file exported from Google Sheets never does',
      });
  }

  /**
   * The rows of a sheet that have any value. `required` columns have to be there, once; values in a column that
   * is neither `required` nor `optional` are not migrated, and the operator is told where they are.
   */
  sheet(name: string, required: string[], optional: string[] = [], mayBeAbsent = false): Sheet {
    this.#opened.add(name);
    const source = this.#workbook.Sheets[name];
    if (!source?.['!ref']) {
      if (mayBeAbsent) this.notes.push(`${name}: the file has no such sheet, or it is empty.`);
      else
        this.problems.push({ sheet: name, reason: 'the file has no such sheet, or it is empty' });
      return { exists: false, rows: [], hasColumn: () => false };
    }
    const range = XLSX.utils.decode_range(source['!ref']);
    const cellAt = (r: number, c: number) =>
      source[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

    const headers = new Map<number, string>();
    for (let c = range.s.c; c <= range.e.c; c++) headers.set(c, String(cellAt(0, c)?.v ?? ''));
    const names = [...headers.values()];
    for (const column of [...required, ...optional]) {
      const count = names.filter((header) => header === column).length;
      if (count > 1)
        this.problems.push({ sheet: name, column, reason: 'the column is there twice' });
      if (count === 0 && required.includes(column))
        this.problems.push({ sheet: name, column, reason: 'the column is missing' });
    }

    const known = new Set([...required, ...optional]);
    const unknown = new Set<number>();
    const rows: Row[] = [];
    for (let r = 1; r <= range.e.r; r++) {
      const cells = new Map<string, XLSX.CellObject>();
      let hasValue = false;
      for (const [c, header] of headers) {
        const cell = cellAt(r, c);
        if (isBlank(cell)) continue;
        hasValue = true;
        if (known.has(header)) cells.set(header, cell!);
        else unknown.add(c);
      }
      if (hasValue) rows.push(new Row(name, r + 1, cells, this.problems));
    }
    // By letter: without its header row, the first row of a sheet is somebody's data
    for (const c of unknown)
      this.notes.push(
        `${name}: column ${XLSX.utils.encode_col(c)} is not one that this app knows. Its values are not migrated.`,
      );
    return { exists: true, rows, hasColumn: (column) => names.includes(column) };
  }

  /** The sheets with values that nothing asked for, by position: a name can be anything. */
  noteOtherSheets() {
    this.#workbook.SheetNames.forEach((name, index) => {
      if (!this.#opened.has(name) && this.#workbook.Sheets[name]?.['!ref'])
        this.notes.push(
          `Sheet number ${index + 1} of the file is not one that this app knows. It is not migrated.`,
        );
    });
  }
}
