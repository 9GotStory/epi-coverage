import { read, utils } from 'xlsx';
import { dateKey } from '../vaccine/dateWarnings';
import { type EpiAge, hdcSourceFields } from '../vaccine/hdcSourceFields';
import { canonicalColumn, cleanData, HdcFileError, uploadRowSchema } from './cleanRows';

export { HdcFileError };

type Row = Record<string, unknown>;

/** Record Identity (`CONTEXT.md` §3) within one Age Group and Fiscal Year: rows with one key are one person. */
export function recordIdentityKey(
  row: Partial<Record<'hoscode' | 'pid' | 'cid' | 'sex' | 'birth' | 'check_vhid', unknown>>,
): string {
  const text = (value: unknown) => String(value ?? '').trim();
  return JSON.stringify([
    text(row.hoscode),
    ...(text(row.pid) ? ['pid', text(row.pid)] : ['cid', text(row.cid)]),
    text(row.sex),
    text(row.birth),
    text(row.check_vhid),
  ]);
}

function readJson(text: string): Row[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's own message quotes the file
    throw new HdcFileError('อ่านไฟล์ JSON ไม่ได้ ไฟล์อาจไม่สมบูรณ์');
  }
  if (
    !Array.isArray(value) ||
    value.some((row) => !row || typeof row !== 'object' || Array.isArray(row))
  ) {
    throw new HdcFileError('JSON ต้องเป็นรายการข้อมูลบุคคล');
  }
  return value;
}

function readMatrix(bytes: ArrayBuffer): unknown[][] {
  try {
    const workbook = read(bytes, { type: 'array', cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ''];
    if (!sheet) return [];
    return utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null, blankrows: false });
  } catch {
    throw new HdcFileError('อ่านไฟล์ Excel ไม่ได้ โปรดตรวจสอบรูปแบบไฟล์');
  }
}

function readWorkbook(bytes: ArrayBuffer): Row[] {
  const [head = [], ...body] = readMatrix(bytes);
  const headers = head.map((value) =>
    String(value ?? '')
      .trim()
      .toLowerCase(),
  );
  const canonical = headers.map(canonicalColumn);
  if (canonical.some((field) => !field) || new Set(canonical).size !== canonical.length)
    throw new HdcFileError('หัวคอลัมน์ว่างหรือซ้ำกัน');
  return body.map((values) =>
    Object.fromEntries(headers.map((field, index) => [field, values[index] ?? null])),
  );
}

/** Refuses a file whose name says that it is about another Age Group. */
export function refuseOtherAge(name: string, age: EpiAge) {
  const namedAge = name.match(/EPI[-_ ]?([1235])YEAR/i)?.[1];
  if (namedAge && Number(namedAge) !== age) throw new HdcFileError('กลุ่มอายุที่เลือกไม่ตรงกับชื่อไฟล์');
}

const REQUIRED_COLUMNS = Object.keys(uploadRowSchema.shape);

/**
 * Reads, normalises and validates an HDC file. The Worker decides with it what is imported; the browser
 * uses it only to show the first rows (Issue #247). Refuses with an `HdcFileError`.
 */
export async function parseHdcFile(file: File, age: EpiAge) {
  const rows = /\.json$/i.test(file.name)
    ? readJson(await file.text())
    : readWorkbook(await file.arrayBuffer());
  if (!rows.length) throw new HdcFileError('ไฟล์ว่างเปล่า');
  const columns = new Set<string>();
  for (const row of rows) {
    const keys = Object.keys(row).map(canonicalColumn);
    if (new Set(keys).size !== keys.length) throw new HdcFileError('ชื่อคอลัมน์ซ้ำหลังปรับชื่อมาตรฐาน');
    for (const key of keys) columns.add(key);
  }

  // First of all: without a header row the "names" of the columns are a child's data, and must not be shown
  const missing = REQUIRED_COLUMNS.filter((field) => !columns.has(field));
  if (missing.length) throw new HdcFileError(`ไม่พบคอลัมน์ที่จำเป็น: ${missing.join(', ')}`);
  const allowed = hdcSourceFields(age);
  const unknown = [...columns].filter((field) => !allowed.includes(field));
  if (unknown.length)
    throw new HdcFileError(`คอลัมน์ไม่รองรับสำหรับกลุ่มอายุ ${age} ปี: ${unknown.join(', ')}`);
  refuseOtherAge(file.name, age);
  if (![...columns].some((field) => field.endsWith('_date')))
    throw new HdcFileError('ไม่พบคอลัมน์วันที่วัคซีน');

  const cleaned = cleanData(rows);
  const seen = new Set<string>();
  for (const [index, row] of cleaned.entries()) {
    const refuse = (reason: string) => new HdcFileError(`แถว ${index + 2}: ${reason}`);
    const validated = uploadRowSchema.safeParse(row);
    if (!validated.success) throw refuse(validated.error.issues[0]!.message);
    if (String(row.cid).includes('*') && !row.pid) throw refuse('CID ถูกปิดบัง ต้องมี PID เพื่อแยกบุคคล');
    if (row.pid != null && row.pid !== '' && !/^\d+$/.test(String(row.pid)))
      throw refuse('PID ไม่ถูกต้อง');
    const key = recordIdentityKey(row);
    if (seen.has(key)) throw refuse('รหัสบุคคลซ้ำในหน่วยบริการเดียวกัน');
    seen.add(key);
    for (const [field, value] of Object.entries(row)) {
      if (value === null) continue;
      if (!['string', 'number', 'boolean'].includes(typeof value))
        throw refuse(`ค่าไม่ถูกต้องใน ${field}`);
      if ((field === 'birth' || field.endsWith('_date')) && !dateKey(value))
        throw refuse(`วันที่ไม่ถูกต้องใน ${field}`);
      if (
        (field.endsWith('_hospcode') || field.endsWith('_input_hosp')) &&
        !/^[A-Za-z0-9]{5}$/.test(String(value))
      ) {
        throw refuse(`${field} ต้องเป็นรหัสตัวอักษร/ตัวเลข 5 ตำแหน่ง`);
      }
    }
  }
  return { rows: cleaned, columns: [...columns] };
}
