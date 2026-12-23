/**
 * ──────────────────────────────────────────────────────────
 * VaccineRules.js — Dynamic Vaccine Rule Engine (GAS Backend)
 * จัดการเกณฑ์การประเมินวัคซีนแบบ Config-Driven
 * แทนที่ Hardcoded Logic ใน vaccine-*.ts ฝั่ง Frontend
 * ──────────────────────────────────────────────────────────
 */

const VACCINE_RULES_SHEET = 'vaccine_rules';

// Validate relationships before any sheet mutation.
function validateDateChecks_(checks, rule, knownFields) {
  if (checks === undefined) return;
  if (
    !checks ||
    typeof checks !== 'object' ||
    Array.isArray(checks) ||
    typeof checks.before_birth !== 'boolean' ||
    typeof checks.allow_on_birth !== 'boolean'
  )
    throw new Error('Invalid date_checks settings');
  const own = [...(rule.required_fields || []), ...(rule.branch_alt_fields || [])];
  for (const key of ['same_day_pairs', 'ordered_pairs']) {
    if (!Array.isArray(checks[key]) || checks[key].length > 500)
      throw new Error('Invalid date pair list');
    const seen = new Set();
    for (const pair of checks[key]) {
      if (
        !pair ||
        typeof pair.field !== 'string' ||
        typeof pair.other_field !== 'string' ||
        pair.field === pair.other_field ||
        !knownFields.has(pair.field) ||
        !knownFields.has(pair.other_field) ||
        (!own.includes(pair.field) && !own.includes(pair.other_field))
      )
        throw new Error('Invalid vaccine date pair');
      const id =
        key === 'same_day_pairs'
          ? [pair.field, pair.other_field].sort().join('|')
          : pair.field + '|' + pair.other_field;
      if (seen.has(id)) throw new Error('Duplicate vaccine date pair');
      seen.add(id);
    }
  }
}
function ensureDateChecksColumn_(sheet) {
  const headers = sheet.getDataRange().getValues()[0];
  if (!headers.includes('date_checks'))
    sheet.getRange(1, headers.length + 1, 1, 1).setValues([['date_checks']]);
}
function parseDateChecks_(value) {
  if (value === '' || value === undefined || value === null) return undefined;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

/**
 * Issue #121 (ADR-0008): Birth Window ของกฎ — born_on_or_after (รวม) / born_before (ไม่รวม)
 * เก็บเป็นข้อความ ISO ค.ศ. yyyy-MM-dd ค่าว่าง = ไม่จำกัด คอลัมน์เพิ่มท้ายชีตแบบ additive เหมือน date_checks
 */
const BIRTH_WINDOW_COLUMNS_ = ['born_on_or_after', 'born_before'];

function isIsoCalendarDate_(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}
// Fail closed: a side is empty or a real calendar date, and a two-sided window must be non-empty.
// `undefined` (older client omitted the field) is allowed here; the caller keeps the stored value.
function validateBirthWindow_(window) {
  for (const side of BIRTH_WINDOW_COLUMNS_) {
    const value = window[side];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || !isIsoCalendarDate_(value)) {
      throw new Error(`Invalid Birth Window: ${side} must be a calendar date yyyy-MM-dd`);
    }
  }
  if (
    window.born_on_or_after &&
    window.born_before &&
    window.born_on_or_after >= window.born_before
  ) {
    throw new Error('Invalid Birth Window: born_on_or_after must be earlier than born_before');
  }
}
function ensureBirthWindowColumns_(sheet) {
  const headers = sheet.getDataRange().getValues()[0];
  const missing = BIRTH_WINDOW_COLUMNS_.filter((name) => !headers.includes(name));
  if (missing.length > 0)
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
}
// Sheets may coerce an ISO text cell into a Date: read it back as its calendar day in the
// spreadsheet time zone (Data.js convention), never through a UTC conversion.
function normalizeBirthWindowCell_(value, timeZoneOf) {
  if (value === undefined || value === null || value === '') return '';
  if (Object.prototype.toString.call(value) === '[object Date]')
    return Utilities.formatDate(value, timeZoneOf(), 'yyyy-MM-dd');
  return String(value).trim();
}
function spreadsheetTimeZoneOnce_() {
  let timeZone;
  return () => timeZone || (timeZone = getSpreadsheet().getSpreadsheetTimeZone());
}
// The window to persist, validated: an omitted side keeps the stored cell, null/'' clears it.
// Throws like validateBirthWindow_; storedRow/headers are the snapshot before any write.
function resolveBirthWindowForSave_(rule, storedRow, headers, timeZoneOf) {
  const window = {};
  for (const side of BIRTH_WINDOW_COLUMNS_) {
    window[side] =
      rule[side] === undefined
        ? normalizeBirthWindowCell_(storedRow[headers.indexOf(side)], timeZoneOf)
        : rule[side] || '';
  }
  validateBirthWindow_(window);
  return window;
}

/**
 * Issue #26 (Decision E — forward-only vaccine identity): a metric_key is
 * ESTABLISHED only when stored as a non-empty string. Absent/null/undefined/
 * empty means no established key; the effective runtime key is the rule_id.
 */
function establishedMetricKey_(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Resolve the metric_key to persist for an incoming rule against its stored state.
 * Returns { error } when the caller attempts an unauthorized lineage change. */
function resolveMetricKeyForSave_(rule, storedKey) {
  const supplied = establishedMetricKey_(rule.metric_key);
  const established = establishedMetricKey_(storedKey);
  if (established) {
    // Ordinary edits must preserve an established lineage; reassignment fails closed.
    if (supplied && supplied !== established) {
      return { error: 'metric_key is established for this rule and cannot be reassigned' };
    }
    return { key: established };
  }
  // No established lineage yet: a genuinely new/legacy rule starts from its own rule_id.
  // A caller may not graft another lineage onto it by supplying a different key.
  if (supplied && supplied !== rule.rule_id) {
    return {
      error: 'metric_key cannot be set to another lineage on a rule without an established key',
    };
  }
  return { key: rule.rule_id };
}

/**
 * ──────────────────────────────────────────────────────────
 * TARGET_AGE_MONTHS_BY_FIELD — แหล่งเดียว (Single Source of Truth)
 * ของ "ค่าเริ่มต้นอายุเป้าหมาย (เดือน)" ราย field ของวัคซีน
 *
 * ใช้โดย: seedVaccineRules, migrateVaccineRulesTargetAge (Setup.js),
 * และ suggestRuleTargetAges (ปุ่ม "อัปเดตอายุเป้าหมาย (Auto)" ในหน้า Rules Engine)
 *
 * หมายเหตุ: นี่คือ "ค่าเริ่มต้น" เท่านั้น — Admin แก้ค่าจริงของแต่ละ rule ได้
 * ผ่านช่อง "อายุเป้าหมาย (เดือน)" ในหน้าจัดการเกณฑ์ (คอลัมน์ target_age_months)
 * ใช้ var เพื่อให้ปลอดภัยต่อการอ้างอิงข้ามไฟล์ใน Google Apps Script
 * ──────────────────────────────────────────────────────────
 */
var TARGET_AGE_MONTHS_BY_FIELD = {
  // แรกเกิด (0 เดือน)
  bcg_date: 0,
  hbv1_date: 0,
  // 2 เดือน
  // หมายเหตุ OPV: ตั้งแต่ 1 ก.ค. 2566 ให้ IPV ที่ 2, 4 เดือน และ OPV เข็มแรกที่ 6 เดือน (สูตร 2 IPV + 3 OPV)
  // opv1/opv2 เป็นของสูตรเดิม (หยอด 2/4/6 เดือน) — OPV 6 เดือนยืนยันแล้วว่ารหัส HDC 083 → opv3_date
  // (docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3.1)
  hbv2_date: 2,
  dtp1_date: 2,
  opv1_date: 2,
  ipv1_date: 2,
  hib1_date: 2,
  rv21_date: 2,
  rv31_date: 2,
  pcv1_date: 2,
  // 4 เดือน
  // หมายเหตุ HBV: โครงสร้าง HOSxP สลับชื่อคอลัมน์ — hbv4_date เก็บเข็มที่ 4 เดือน (โดส 3)
  // และ hbv3_date เก็บเข็มที่ 6 เดือน (โดส 4) — ยืนยันโดยเจ้าของข้อมูล (10 ก.ย. 2569)
  hbv4_date: 4,
  dtp2_date: 4,
  opv2_date: 4,
  ipv2_date: 4,
  hib2_date: 4,
  rv22_date: 4,
  rv32_date: 4,
  pcv2_date: 4,
  // 6 เดือน
  hbv3_date: 6,
  dtp3_date: 6,
  opv3_date: 6,
  hib3_date: 6,
  rv33_date: 6,
  pcv3_date: 6,
  // 9 เดือน
  mmr1_date: 9,
  // 1 ปี (12 เดือน) — LAJE1 ตามกำหนดการ 2569 (docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3)
  j11_date: 12,
  // JE เชื้อตาย: ยังไม่ยืนยันอายุรายเข็ม — กำหนดการ 2569 ไม่มี JE เชื้อตาย และแหล่งปฐมภูมิระบุเพียงว่า
  // 051+052 อยู่ใต้ "LAJE/JE 1 ปี" โดย 052 ห่างจาก 051 อย่างน้อย 7 วัน (research §3, §4 ข้อ 2)
  // 13 เดือนของ je2 เป็นค่าตั้งต้นของ repo เพื่อเรียง je1 ก่อน je2 ใน date_checks
  je1_date: 12,
  je2_date: 13,
  // 1 ปีครึ่ง (18 เดือน)
  dtp4_date: 18,
  opv4_date: 18,
  mmr2_date: 18,
  // 2 ปีครึ่ง (30 เดือน)
  je3_date: 30,
  j12_date: 30,
  // 4 ปี (48 เดือน)
  dtp5_date: 48,
  opv5_date: 48,
};

/**
 * คำนวณอายุเป้าหมายของ rule จาก field ทั้งหมด (ใช้ค่าสูงสุด)
 * @returns {number|null} null ถ้าไม่รู้จัก field ใดเลย
 */
function computeTargetAgeMonths(rule) {
  const fields = [...(rule.required_fields || []), ...(rule.branch_alt_fields || [])];
  let max = null;
  for (const f of fields) {
    if (TARGET_AGE_MONTHS_BY_FIELD[f] !== undefined) {
      max =
        max === null ? TARGET_AGE_MONTHS_BY_FIELD[f] : Math.max(max, TARGET_AGE_MONTHS_BY_FIELD[f]);
    }
  }
  return max;
}

// รูปแบบฟิลด์ตามชุดวัคซีน เช่น hbv1_date, rv31_date, j12_date
var FIELD_SERIES_RE_ = /^(hbv|dtp|hib|ipv|opv|mmr|pcv|je|j1|rv2|rv3)(\d+)_date$/;

/**
 * สร้าง date_checks เป็น "ค่าจริง" ตอน seed — ทุกค่ามีที่มาจากแหล่งเดียว (TARGET_AGE_MONTHS_BY_FIELD):
 * - before_birth: เปิดตรวจวันที่ก่อนวันเกิดทุกเข็ม
 * - allow_on_birth: อนุญาตเฉพาะวัคซีนแรกเกิด (อายุเป้าหมาย 0 เดือน)
 * - same_day_pairs / ordered_pairs: คู่เข็มในชุดเดียวกัน เรียงตาม "อายุเป้าหมาย" (ไม่ใช่เลขเข็ม
 *   เพื่อให้ถูกต้องแม้ชื่อคอลัมน์กับลำดับโดสไม่ตรงกัน) และต้องมีอย่างน้อยหนึ่งเข็มอยู่ใน rule นี้
 * Admin แก้ค่าเหล่านี้ผ่านหน้า Rules Engine ได้ภายหลัง
 * @param {object} rule - rule ที่กำลังจะ seed
 * @param {object[]} peerRules - rules ทั้งหมดของกลุ่มอายุเดียวกัน (ใช้รวบรวมฟิลด์คู่เทียบ)
 */
function buildSeedDateChecks_(rule, peerRules) {
  const own = [...(rule.required_fields || []), ...(rule.branch_alt_fields || [])];
  const fields = [];
  for (const r of peerRules) {
    for (const f of [...(r.required_fields || []), ...(r.branch_alt_fields || [])]) {
      if (f && !fields.includes(f)) fields.push(f);
    }
  }
  const sameDay = [];
  const ordered = [];
  for (const a of fields) {
    const ma = FIELD_SERIES_RE_.exec(a);
    if (!ma) continue;
    const ageA = TARGET_AGE_MONTHS_BY_FIELD[a];
    if (ageA === undefined) continue;
    for (const b of fields) {
      if (a === b) continue;
      const mb = FIELD_SERIES_RE_.exec(b);
      if (!mb || mb[1] !== ma[1]) continue;
      const ageB = TARGET_AGE_MONTHS_BY_FIELD[b];
      if (ageB === undefined || ageA >= ageB) continue;
      if (!own.includes(a) && !own.includes(b)) continue;
      sameDay.push({ field: a, other_field: b });
      ordered.push({ field: a, other_field: b });
    }
  }
  return {
    before_birth: true,
    allow_on_birth: computeTargetAgeMonths(rule) === 0,
    same_day_pairs: sameDay,
    ordered_pairs: ordered,
  };
}

/**
 * คำนวณ "ค่าเริ่มต้นอายุเป้าหมาย" ของ rules ที่ส่งมา (ใช้โดยปุ่ม Auto ในหน้า Rules Engine)
 * เพื่อไม่ให้ frontend ต้องฮาร์ดโค้ด map ไว้เอง — แหล่งเดียวคือ TARGET_AGE_MONTHS_BY_FIELD
 * @param {object[]} rules - rule objects ที่มี rule_id + required_fields (+ branch_alt_fields)
 * @returns {{suggestions: {rule_id: string, target_age_months: number|null}[]}}
 */
function suggestRuleTargetAges(rules) {
  if (!rules || !Array.isArray(rules)) {
    return { suggestions: [] };
  }
  const suggestions = rules.map((rule) => ({
    rule_id: rule.rule_id,
    target_age_months: computeTargetAgeMonths(rule),
  }));
  return { suggestions };
}

/**
 * แนะนำ date_checks (คู่เข็ม same_day/ordered ฯลฯ) ของ rules ที่ส่งมา
 * ใช้ตอนสร้าง/แก้ไข rule ในหน้า Rules Engine — ตรรกะเดียวกับตอน seed
 * (แหล่งที่มาเดียว: TARGET_AGE_MONTHS_BY_FIELD ผ่าน buildSeedDateChecks_)
 * ส่ง rule ที่สนใจมาพร้อม peers ของกลุ่มอายุเดียวกันเพื่อให้จับคู่เข็มข้าม rule ได้ครบ
 * @param {object[]} rules - rule objects (rule แรกคือ rule ที่กำลังแก้ หรือส่งทั้งชุดเพื่ออัปเดตหลาย rule)
 * @returns {{suggestions: {rule_id: string, date_checks: object}[]}}
 */
function suggestRuleDateChecks(rules) {
  if (!rules || !Array.isArray(rules)) {
    return { suggestions: [] };
  }
  const suggestions = rules.map((rule) => ({
    rule_id: rule.rule_id,
    date_checks: buildSeedDateChecks_(
      rule,
      rules.filter((r) => r.age_group === rule.age_group),
    ),
  }));
  return { suggestions };
}

/**
 * ดึง Vaccine Rules สำหรับปีงบประมาณและกลุ่มอายุที่ระบุ (รวมกฎที่ is_active = false)
 * ให้ฝั่งผู้ใช้กรอง is_active เอง — หน้า Rules Engine ต้องเห็นกฎที่ปิดอยู่เพื่อเปิดคืนได้
 * และ Batch Save จะได้ไม่ลบกฎที่ปิดอยู่ทิ้งโดยไม่ตั้งใจ
 * @param {string|number} fiscalYear - ปีงบประมาณ เช่น 2568
 * @param {string} ageGroup - กลุ่มอายุ ('1yr', '2yr', '3yr', '5yr')
 * @returns {object[]} Array ของ Rules ทั้งหมดของปีและกลุ่มอายุนั้น
 */
/**
 * Issue #76: bounded script lock around every vaccine_rules mutation — ทั้งชุด
 * อ่าน-ตัดสิน-เขียนเกิดภายใต้ lock เดียวและปล่อยเสมอใน finally ก่อนหน้านี้
 * batchSaveRules/seed/clone ทำ read-modify-write ทั้งชีตโดยไม่มี lock ทำให้
 * การบันทึกพร้อมกันเขียนทับกันเงียบ ๆ
 */
const RULES_WRITE_LOCK_TIMEOUT_MS = 60000;

function withRulesLock_(work) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(RULES_WRITE_LOCK_TIMEOUT_MS);
  } catch (e) {
    return {
      success: false,
      status: 'rules_busy',
      error: 'vaccine_rules lock busy; no changes were made.',
    };
  }
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}

/**
 * Issue #76: cell parity สำหรับ read-back verification — เซลล์สตริงต้องอ่านกลับเป็น
 * สตริงเดิมทุกประการ, Date เทียบตาม instant, Number ยอมรับเพิ่มรูปข้อความทศนิยมตรงตัว
 * (เซลล์ที่ถูก format เป็นข้อความ) นอกนั้นเทียบเคร้งครัด เจตนาเดียวกับ openDataCellParity
 * (OpenData.js) โดยไม่ผูก graph การโหลดของสองไฟล์เข้าด้วยกัน
 * Issue #77: ค่าที่ถูก escape (sanitizeSheetText) มีสถานะหลังเขียนที่ชอบธรรมสองแบบ —
 * Sheets กลืน apostrophe นำหน้าตอนเขียน (USER_ENTERED) จึงอ่านกลับเป็นข้อความก่อน escape
 * ส่วน harness sheet เก็บรูป escape ตรง ๆ ยอมรับเฉพาะสองสถานะนี้ ไม่ยอมอื่น
 */
function ruleCellParity_(intended, observed) {
  if (typeof intended === 'string')
    return observed === intended || observed === unescapeSheetText(intended);
  if (intended instanceof Date)
    return observed instanceof Date && observed.getTime() === intended.getTime();
  if (typeof intended === 'number' && Number.isFinite(intended)) {
    return observed === intended || observed === String(intended);
  }
  return observed === intended;
}

/**
 * Issue #76: commit บริเวณข้อมูลทั้งหมดด้วย setValues สี่เหลี่ยมเดียวแบบเติม padding —
 * ไม่มี clear-before-write — แล้วตรวจ read-back ด้วย commit states ที่ซื่อสัตย์
 * (ตามวินัยเดียวกับ sync OpenData ที่ harden ไว้แล้ว) padding เติมหางเดิมที่ยาวกว่า
 * ให้ว่างในการเขียนครั้งเดียวกัน จึงไม่ต้อง clearContent หรือ deleteRow อีก
 * คืน { verified: true } หรือ { verified: false, commitState: 'commit_uncertain' | 'commit_failure' }
 */
function commitRulesRectangle_(sheet, headers, rows, previousDataRowCount) {
  const width = headers.length;
  const height = Math.max(previousDataRowCount, rows.length);
  const matrix = rows.slice();
  while (matrix.length < height) matrix.push(Array(width).fill(''));
  // Issue #77: escape formula triggers (=, +, -, @) ในสตริงทุกค่าที่จะ persist —
  // ทั้งข้อความที่ admin ส่งมาและแถวเดิมที่ถูกเขียนซ้ำผ่าน rectangle
  const safeMatrix = matrix.map((row) => row.map(sanitizeSheetText));
  let writeAttempted = false;
  try {
    const hdcCodeColIndex = headers.indexOf('hdc_code');
    if (hdcCodeColIndex !== -1) {
      sheet.getRange(2, hdcCodeColIndex + 1, height, 1).setNumberFormat('@');
    }
    // Issue #121: เก็บ Birth Window เป็นข้อความ — กัน Sheets แปลง yyyy-MM-dd เป็น Date
    for (const name of BIRTH_WINDOW_COLUMNS_) {
      const col = headers.indexOf(name);
      if (col !== -1) sheet.getRange(2, col + 1, height, 1).setNumberFormat('@');
    }
    const target = sheet.getRange(2, 1, height, width);
    writeAttempted = true; // throw หลังจุดนี้คือความไม่ชัดเจน (batch อาจถูก apply ไปแล้ว)
    target.setValues(safeMatrix);
    SpreadsheetApp.flush();
    const readBack = target.getValues();
    const verified =
      readBack.length === height &&
      readBack.every(
        (row, i) =>
          row.length === width && row.every((cell, j) => ruleCellParity_(safeMatrix[i][j], cell)),
      );
    return verified ? { verified: true } : { verified: false, commitState: 'commit_uncertain' };
  } catch (e) {
    // writeAttempted เป็นตัวกำกับความจริงเท่านั้น: format-throw = ค่ายังไม่ถูกเขียน (commit_failure);
    // setValues/flush/read-back throw = เขียนแล้วหรือไม่ก็ไม่รู้ (commit_uncertain) — ห้ามอ้างว่าสำเร็จ
    return { verified: false, commitState: writeAttempted ? 'commit_uncertain' : 'commit_failure' };
  }
}

function getVaccineRules(fiscalYear, ageGroup) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(VACCINE_RULES_SHEET);
  if (!sheet || sheet.getLastRow() <= 1) return [];

  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const timeZoneOf = spreadsheetTimeZoneOnce_();

  return data
    .slice(1)
    .map((row) => arrayToObj(headers, row))
    .filter((r) => String(r.fiscal_year) === String(fiscalYear) && r.age_group === ageGroup)
    .map((r) => {
      // Parse JSON fields
      let requiredFields = [];
      let branchAltFields = [];
      try {
        requiredFields = JSON.parse(r.required_fields || '[]');
      } catch (e) {
        /* ignore */
      }
      try {
        branchAltFields = JSON.parse(r.branch_alt_fields || '[]');
      } catch (e) {
        /* ignore */
      }
      // Issue #80: projection สำหรับการอ่านสาธารณะ — ตัด updated_by (อีเมล admin)
      // ออกจาก payload เพราะ endpoint นี้เรียกได้โดยไม่ต้อง authenticate
      const { updated_by, ...publicRule } = {
        ...r,
        fiscal_year: Number(r.fiscal_year),
        view_type: Number(r.view_type),
        date_checks: parseDateChecks_(r.date_checks),
        required_fields: requiredFields,
        branch_alt_fields: branchAltFields,
        // Issue #26 (Decision E): expose the EFFECTIVE forward identity — the stored
        // key when established, otherwise this rule's own rule_id. Runtime identity
        // only; it never claims equivalence with another fiscal year.
        metric_key: establishedMetricKey_(r.metric_key) || r.rule_id,
        // Issue #121: normalized yyyy-MM-dd or '' (a sheet without the columns has no window)
        born_on_or_after: normalizeBirthWindowCell_(r.born_on_or_after, timeZoneOf),
        born_before: normalizeBirthWindowCell_(r.born_before, timeZoneOf),
        is_active: r.is_active === true || r.is_active === 'TRUE' || r.is_active === 'true',
        is_required_for_v2:
          r.is_required_for_v2 === true ||
          r.is_required_for_v2 === 'TRUE' ||
          r.is_required_for_v2 === 'true',
      };
      return publicRule;
    });
}

/**
 * Issue #80: ชื่อแสดงผล (display_name) เป็นคีย์ของผลประเมินใน engine (results/passedVaccines)
 * rule ที่ active ชื่อซ้ำกันใน (fiscal_year, age_group, view_type) เดียวกันจะถูกยุบรวม
 * ขณะที่ตัวนับนับทั้งสอง rule — coverage เกิน 100% ได้ จึงต้องปฏิเสธชุดที่ซ้ำชื่อ
 * (ต่าง view_type หรือ is_active = false ไม่กระทบกัน)
 *
 * PRECONDITION: ผู้เรียกต้องส่ง rules ที่ถูกจำกัดขอบเขตเหลือหนึ่ง (fiscal_year, age_group)
 * แล้วเท่านั้น — คีย์ของการตรวจคือ view_type + display_name (trim แล้ว) สอดคล้องกับ
 * การเทียบชื่อใน RuleEditModal ฝั่งหน้าเว็บ
 * @returns {string|null} ข้อความ error เมื่อพบชื่อซ้ำ ไม่งั้น null
 */
function findDuplicateActiveDisplayName_(rules) {
  const seen = new Set();
  for (const rule of rules) {
    if (rule.is_active === false) continue;
    const name = String(rule.display_name || '').trim();
    const key = `${Number(rule.view_type)}|${name}`;
    if (seen.has(key)) {
      return `duplicate active display_name "${name}" in view ${Number(rule.view_type)} — evaluation results are keyed by display_name`;
    }
    seen.add(key);
  }
  return null;
}

const RULE_FIELD_NAME_RE_ = /^[a-z][a-z0-9_]*_date$/;
const RULE_LOGIC_TYPES_ = ['ALL', 'ANY', 'BRANCH'];
function hasTargetAge_(value) {
  return value !== undefined && value !== null && value !== '';
}
/**
 * Issue #148: โครงสร้างของ rule ตรวจที่ server ทุกเส้นทางเขียน (saveVaccineRule, batchSaveRules)
 * ก่อนเขียนใด ๆ แบบ fail closed — ฟอร์มหน้าเว็บไม่ใช่ผู้ตัดสิน
 * target_age_months ไม่บังคับ (rule เดิมอาศัยค่าตั้งต้นราย field ได้) แต่ถ้ามีต้องเป็นจำนวนเต็มไม่ติดลบ
 * @throws {Error} ข้อความระบุ rule ที่ผิด
 */
function validateRuleStructure_(rule) {
  const fail = (message) => {
    throw new Error(`rule ${rule && rule.rule_id}: ${message}`);
  };
  if (
    !rule ||
    typeof rule !== 'object' ||
    typeof rule.rule_id !== 'string' ||
    rule.rule_id.trim() === ''
  )
    fail('rule_id is required');
  if (typeof rule.display_name !== 'string' || rule.display_name.trim() === '')
    fail('display_name is required');
  if (typeof rule.vaccine_group !== 'string' || rule.vaccine_group.trim() === '')
    fail('vaccine_group is required');
  if (rule.view_type !== 1 && rule.view_type !== 2) fail('view_type must be 1 or 2');
  if (!RULE_LOGIC_TYPES_.includes(rule.logic_type))
    fail(`logic_type must be one of: ${RULE_LOGIC_TYPES_.join(', ')}`);
  const validatedColumns = (value, name) => {
    if (value !== undefined && !Array.isArray(value)) fail(`${name} must be an array`);
    for (const field of value || []) {
      if (typeof field !== 'string' || !RULE_FIELD_NAME_RE_.test(field))
        fail(`${name} entry "${field}" must match ${RULE_FIELD_NAME_RE_.source}`);
    }
    return value || [];
  };
  if (validatedColumns(rule.required_fields, 'required_fields').length === 0)
    fail('required_fields needs at least one column');
  if (
    validatedColumns(rule.branch_alt_fields, 'branch_alt_fields').length === 0 &&
    rule.logic_type === 'BRANCH'
  )
    fail('a BRANCH rule needs at least one branch_alt_fields column');
  if (
    hasTargetAge_(rule.target_age_months) &&
    !(Number.isInteger(rule.target_age_months) && rule.target_age_months >= 0)
  ) {
    fail('target_age_months must be a non-negative whole number');
  }
}

/**
 * บันทึก Vaccine Rule (Insert หรือ Update)
 * @param {object} rule - Rule object ที่ต้องการบันทึก
 * @param {string} adminEmail - Email ของ Admin ที่แก้ไข
 */
function saveVaccineRule(rule, adminEmail) {
  if (!rule || !rule.rule_id) {
    return { success: false, error: 'rule and rule_id are required' };
  }
  try {
    validateRuleStructure_(rule);
  } catch (error) {
    return { success: false, error: error.message };
  }

  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(VACCINE_RULES_SHEET);
  if (!sheet) return { success: false, error: 'vaccine_rules sheet not found. Run setup first.' };

  try {
    const incoming = [rule];
    const known = new Set(Object.keys(TARGET_AGE_MONTHS_BY_FIELD));
    const peers = getVaccineRules(rule.fiscal_year, rule.age_group);
    [...incoming, ...peers].forEach((r) =>
      [...(r.required_fields || []), ...(r.branch_alt_fields || [])].forEach((f) => {
        if (typeof f === 'string' && RULE_FIELD_NAME_RE_.test(f)) known.add(f);
      }),
    );
    incoming.forEach((r) => validateDateChecks_(r.date_checks, r, known));
    incoming.forEach(validateBirthWindow_);
  } catch (error) {
    return { success: false, error: error.message };
  }
  ensureDateChecksColumn_(sheet);

  // Issue #76: อ่าน-ตัดสิน-เขียนทั้งลำดับเกิดภายใต้ lock เดียว (release เสมอใน finally)
  return withRulesLock_(() => {
    const data = sheet.getDataRange().getValues();
    let headers = data[0];
    const idCol = headers.indexOf('rule_id');

    // Issue #80: ตัดสินชื่อ active ซ้ำภายใต้ lock จาก snapshot เดียวกับที่จะเขียน —
    // ตัดสินก่อนขึ้น lock ทำให้การบันทึกสองฉบับพร้อมกันผ่านการตรวจทั้งคู่ (TOCTOU)
    // (เทียบกับ peers ที่ตัดตัว rule เองออก เพื่อให้แก้ชื่อ/บันทึกซ้ำที่เดิมผ่านได้)
    const duplicateName = findDuplicateActiveDisplayName_([
      rule,
      ...getVaccineRules(rule.fiscal_year, rule.age_group).filter(
        (p) => p.rule_id !== rule.rule_id,
      ),
    ]);
    if (duplicateName) return { success: false, error: duplicateName };

    // Serialize JSON fields
    const requiredFieldsJson = JSON.stringify(
      Array.isArray(rule.required_fields) ? rule.required_fields : [],
    );
    const branchAltFieldsJson = JSON.stringify(
      Array.isArray(rule.branch_alt_fields) ? rule.branch_alt_fields : [],
    );

    const now = new Date();

    // ค้นหา Row ที่มีอยู่แล้ว
    let existingRowIndex = -1;
    for (let i = 1; i < data.length; i++) {
      if (data[i][idCol] === rule.rule_id) {
        existingRowIndex = i + 1; // 1-indexed
        break;
      }
    }

    // Issue #26 (Decision E): resolve the forward identity BEFORE any sheet mutation —
    // an unauthorized lineage change fails closed leaving the row fully untouched.
    const metricKeyCol = headers.indexOf('metric_key');
    const storedKey =
      existingRowIndex > 0 && metricKeyCol !== -1
        ? data[existingRowIndex - 1][metricKeyCol]
        : undefined;
    const metricKeyResolution = resolveMetricKeyForSave_(rule, storedKey);
    if (metricKeyResolution.error) {
      return { success: false, error: metricKeyResolution.error };
    }

    // Issue #121: a side omitted by an older client keeps its stored value — validate the
    // window as it will be stored, still before any row write
    let birthWindow;
    try {
      birthWindow = resolveBirthWindowForSave_(
        rule,
        existingRowIndex > 0 ? data[existingRowIndex - 1] : [],
        headers,
        spreadsheetTimeZoneOnce_(),
      );
    } catch (error) {
      return { success: false, error: error.message };
    }
    // every rejection above leaves the sheet untouched; only now append the missing columns
    // (existing column indices are unchanged, so the snapshot rows still line up)
    ensureBirthWindowColumns_(sheet);
    headers = sheet.getDataRange().getValues()[0];

    // ป้องกันเลข 0 นำหน้าหาย สำหรับ hdc_code
    const hdcCodeColIndex = headers.indexOf('hdc_code');
    const targetRow = existingRowIndex !== -1 ? existingRowIndex : sheet.getLastRow() + 1;
    if (hdcCodeColIndex !== -1) {
      sheet.getRange(targetRow, hdcCodeColIndex + 1).setNumberFormat('@');
    }
    for (const side of BIRTH_WINDOW_COLUMNS_) {
      sheet.getRange(targetRow, headers.indexOf(side) + 1).setNumberFormat('@');
    }

    const rowData = headers.map((header) => {
      switch (header) {
        case 'rule_id':
          return rule.rule_id;
        case 'fiscal_year':
          return rule.fiscal_year;
        case 'age_group':
          return rule.age_group;
        case 'view_type':
          return rule.view_type;
        case 'vaccine_group':
          return rule.vaccine_group || '';
        case 'display_name':
          return rule.display_name || '';
        case 'hdc_code':
          return rule.hdc_code || '';
        case 'required_fields':
          return requiredFieldsJson;
        case 'logic_type':
          return rule.logic_type;
        case 'branch_alt_fields':
          return branchAltFieldsJson;
        case 'is_required_for_v2':
          return rule.is_required_for_v2 !== false;
        case 'is_active':
          return rule.is_active !== false;
        case 'target_age_months':
          return hasTargetAge_(rule.target_age_months) ? rule.target_age_months : '';
        case 'date_checks':
          return rule.date_checks === undefined
            ? existingRowIndex > 0
              ? data[existingRowIndex - 1][headers.indexOf('date_checks')] || ''
              : ''
            : JSON.stringify(rule.date_checks);
        case 'note':
          return rule.note || '';
        case 'born_on_or_after':
        case 'born_before':
          return birthWindow[header];
        case 'metric_key':
          return metricKeyResolution.key;
        case 'updated_at':
          return now;
        case 'updated_by':
          return adminEmail || '';
        default:
          return '';
      }
    });

    // Issue #77: escape formula triggers (=, +, -, @) in admin-supplied rule text before persisting.
    const safeRowData = rowData.map(sanitizeSheetText);
    if (existingRowIndex > 0) {
      sheet.getRange(existingRowIndex, 1, 1, headers.length).setValues([safeRowData]);
    } else {
      const nextRow = sheet.getLastRow() + 1;
      sheet.getRange(nextRow, 1, 1, headers.length).setValues([safeRowData]);
    }

    logAction(
      'SYSTEM',
      adminEmail,
      'save_vaccine_rule',
      `Saved rule ${rule.rule_id} for fiscal_year=${rule.fiscal_year}, age_group=${rule.age_group}`,
    );

    return {
      success: true,
      rule_id: rule.rule_id,
      action: existingRowIndex > 0 ? 'updated' : 'inserted',
    };
  });
}

/**
 * บันทึก Vaccine Rules ทั้งหมดสำหรับกลุ่มอายุและปีงบประมาณนั้นๆ
 * โดยแทนที่ชุดของ (fiscal_year, age_group) ทั้งชุดด้วยการเขียนสี่เหลี่ยมเดียว
 * Issue #148: rule ที่ไม่มีในชีตคือการเพิ่ม และการลบต้องระบุชื่อใน deletedRuleIds เท่านั้น —
 * rule ที่เก็บไว้แต่หายจาก request โดยไม่ถูกระบุ ทำให้ทั้ง request ถูกปฏิเสธ (ไม่มีการลบเงียบ)
 * @param {string[]} [deletedRuleIds] - rule_id ที่จะลบ (ไม่ส่ง = ไม่ลบ)
 */
function batchSaveRules(fiscalYear, ageGroup, rules, adminEmail, deletedRuleIds) {
  if (!fiscalYear || !ageGroup || !rules || !Array.isArray(rules)) {
    return { success: false, error: 'fiscalYear, ageGroup, and rules array are required' };
  }
  const deletedIds = deletedRuleIds === undefined || deletedRuleIds === null ? [] : deletedRuleIds;
  if (!Array.isArray(deletedIds) || deletedIds.some((id) => typeof id !== 'string' || id === '')) {
    return { success: false, error: 'deleted_rule_ids must be an array of rule ids' };
  }

  // Issue #76: ทั้ง lifecycle (อ่าน keptRows, ตัดสิน metric_key, commit) เกิดภายใต้ lock
  // เดียว — กันการบันทึกพร้อมกันอ่านสแนปช็อตเก่าแล้วเขียนทับกันเงียบ ๆ
  return withRulesLock_(() => {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(VACCINE_RULES_SHEET);
    if (!sheet) return { success: false, error: 'vaccine_rules sheet not found.' };

    try {
      const incoming = rules;
      incoming.forEach(validateRuleStructure_);
      const seenIds = new Set();
      for (const rule of incoming) {
        if (seenIds.has(rule.rule_id))
          return {
            success: false,
            error: `rule ${rule.rule_id}: appears more than once in the request`,
          };
        seenIds.add(rule.rule_id);
      }
      const known = new Set(Object.keys(TARGET_AGE_MONTHS_BY_FIELD));
      const peers = getVaccineRules(
        incoming[0]?.fiscal_year || fiscalYear,
        incoming[0]?.age_group || ageGroup,
      );
      [...incoming, ...peers].forEach((r) =>
        [...(r.required_fields || []), ...(r.branch_alt_fields || [])].forEach((f) => {
          if (typeof f === 'string' && RULE_FIELD_NAME_RE_.test(f)) known.add(f);
        }),
      );
      incoming.forEach((r) => validateDateChecks_(r.date_checks, r, known));
      incoming.forEach(validateBirthWindow_);
      // Issue #80: batch แทนที่ rules ของ (fiscal_year, age_group) ทั้งชุด —
      // ตรวจชื่อ active ซ้ำภายในชุดใหม่เอง (ชุดเดิมจะถูกแทนที่ทั้งหมด)
      const duplicateName = findDuplicateActiveDisplayName_(incoming);
      if (duplicateName) return { success: false, error: duplicateName };
    } catch (error) {
      return { success: false, error: error.message };
    }
    ensureDateChecksColumn_(sheet);

    const snapshot = sheet.getDataRange().getValues();
    const snapshotHeaders = snapshot[0];

    // Issue #26 (Decision E): resolve every incoming rule's forward identity against its
    // STORED key BEFORE any sheet mutation. Established keys survive older-client omission
    // and replacement; attempted lineage reassignment fails the whole batch with the
    // (FY, ageGroup) ruleset untouched.
    const idColIndex = snapshotHeaders.indexOf('rule_id');
    const metricKeyColIndex = snapshotHeaders.indexOf('metric_key');
    const storedKeyByRuleId = new Map();
    const storedNameByRuleId = new Map();
    for (let i = 1; i < snapshot.length; i++) {
      const stored = arrayToObj(snapshotHeaders, snapshot[i]);
      if (String(stored.fiscal_year) === String(fiscalYear) && stored.age_group === ageGroup) {
        storedKeyByRuleId.set(
          snapshot[i][idColIndex],
          metricKeyColIndex !== -1 ? snapshot[i][metricKeyColIndex] : undefined,
        );
        storedNameByRuleId.set(snapshot[i][idColIndex], stored.display_name);
      }
    }

    // Issue #148: every deletion is named, against the same snapshot that is written
    const incomingIds = new Set(rules.map((rule) => rule.rule_id));
    for (const id of deletedIds) {
      if (!storedKeyByRuleId.has(id))
        return {
          success: false,
          error: `deleted rule ${id} is not a stored rule of fiscal_year=${fiscalYear}, age_group=${ageGroup}`,
        };
      if (incomingIds.has(id))
        return { success: false, error: `rule ${id} is both saved and deleted in one request` };
    }
    for (const id of storedKeyByRuleId.keys()) {
      if (!incomingIds.has(id) && !deletedIds.includes(id)) {
        return {
          success: false,
          error: `stored rule ${id} is missing from the request and not listed in deleted_rule_ids`,
        };
      }
    }
    if (rules.length === 0) {
      return {
        success: false,
        error: `the save would leave fiscal_year=${fiscalYear}, age_group=${ageGroup} with no rules; deactivate a rule instead`,
      };
    }

    const resolvedMetricKeys = new Map();
    for (const rule of rules) {
      const resolution = resolveMetricKeyForSave_(rule, storedKeyByRuleId.get(rule.rule_id));
      if (resolution.error) {
        return { success: false, error: `rule ${rule.rule_id}: ${resolution.error}` };
      }
      resolvedMetricKeys.set(rule.rule_id, resolution.key);
    }

    // Issue #121: resolve each rule's Birth Window as it will be stored (omitted side keeps the
    // stored cell) and validate it before any sheet mutation
    const timeZoneOf = spreadsheetTimeZoneOnce_();
    const resolvedBirthWindows = new Map();
    for (const rule of rules) {
      const storedRow = snapshot.slice(1).find((row) => row[idColIndex] === rule.rule_id) || [];
      try {
        resolvedBirthWindows.set(
          rule.rule_id,
          resolveBirthWindowForSave_(rule, storedRow, snapshotHeaders, timeZoneOf),
        );
      } catch (error) {
        return { success: false, error: `rule ${rule.rule_id}: ${error.message}` };
      }
    }

    // every rejection above leaves the sheet untouched; only now append the missing Birth Window
    // columns, then work on the widened snapshot (existing column indices are unchanged)
    ensureBirthWindowColumns_(sheet);
    const data = sheet.getDataRange().getValues();
    const headers = data[0];

    // 1. แยก row ที่ไม่เกี่ยวข้องเก็บไว้ (ปีอื่น หรือกลุ่มอายุอื่น)
    const keptRows = [];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const obj = arrayToObj(headers, row);
      // ถ้าไม่ใช่เป้าหมาย ให้เก็บไว้
      if (String(obj.fiscal_year) !== String(fiscalYear) || obj.age_group !== ageGroup) {
        keptRows.push(row);
      }
    }

    // 2. แปลง new rules ให้เป็นรูปแบบ row
    const now = new Date();
    const newRows = rules.map((rule) => {
      return headers.map((header) => {
        switch (header) {
          case 'rule_id':
            return rule.rule_id;
          case 'fiscal_year':
            return fiscalYear;
          case 'age_group':
            return ageGroup;
          case 'view_type':
            return rule.view_type;
          case 'vaccine_group':
            return rule.vaccine_group || '';
          case 'display_name':
            return rule.display_name || '';
          case 'hdc_code':
            return rule.hdc_code || '';
          case 'required_fields':
            return JSON.stringify(rule.required_fields || []);
          case 'logic_type':
            return rule.logic_type;
          case 'branch_alt_fields':
            return JSON.stringify(rule.branch_alt_fields || []);
          case 'is_required_for_v2':
            return rule.is_required_for_v2 !== false;
          case 'is_active':
            return rule.is_active !== false;
          case 'target_age_months':
            return hasTargetAge_(rule.target_age_months) ? rule.target_age_months : '';
          case 'date_checks':
            return rule.date_checks === undefined
              ? data.slice(1).find((row) => row[headers.indexOf('rule_id')] === rule.rule_id)?.[
                  headers.indexOf('date_checks')
                ] || ''
              : JSON.stringify(rule.date_checks);
          case 'metric_key':
            return resolvedMetricKeys.get(rule.rule_id);
          case 'born_on_or_after':
          case 'born_before':
            return resolvedBirthWindows.get(rule.rule_id)[header];
          case 'note':
            return rule.note || '';
          case 'updated_at':
            return now;
          case 'updated_by':
            return adminEmail || '';
          default:
            return '';
        }
      });
    });

    // 3. Issue #76: single padded rectangular replacement — ไม่มี clear-before-write อีกต่อไป
    //    (ช่องว่าง clear→setValues เดิมทำให้พังชั่วขณะแล้วกฎหายทุกปีทั้งชีต) stale tail
    //    ถูกเติมให้ว่างในการเขียนครั้งเดียวกัน และ read-back ถูกตรวจก่อนอ้างความสำเร็จ
    const commit = commitRulesRectangle_(
      sheet,
      headers,
      [...keptRows, ...newRows],
      data.length - 1,
    );
    if (!commit.verified) {
      logAction(
        'SYSTEM',
        adminEmail,
        'batch_save_rules',
        `Commit ${commit.commitState} for fiscal_year=${fiscalYear}, age_group=${ageGroup} — no success claimed`,
      );
      return {
        success: false,
        status: commit.commitState,
        error:
          commit.commitState === 'commit_failure'
            ? 'vaccine_rules commit failed before any value write.'
            : 'vaccine_rules commit could not be verified; the sheet may be partially applied — inspect before retrying.',
      };
    }

    // Issue #148: configuration only (rule_id, display_name) — no individual-level data
    const added = rules
      .filter((rule) => !storedKeyByRuleId.has(rule.rule_id))
      .map((rule) => ({ rule_id: rule.rule_id, display_name: rule.display_name }));
    const deleted = deletedIds.map((id) => ({
      rule_id: id,
      display_name: storedNameByRuleId.get(id),
    }));
    logAction(
      'SYSTEM',
      adminEmail,
      'batch_save_rules',
      `Batch saved ${newRows.length} rules for fiscal_year=${fiscalYear}, age_group=${ageGroup}; ` +
        `added=${JSON.stringify(added)}; deleted=${JSON.stringify(deleted)}`,
    );

    return { success: true, saved_count: newRows.length };
  });
}

/**
 * คัดลอก Rules จากปีหนึ่งไปอีกปี (Clone)
 * @param {string|number} fromYear - ปีต้นทาง
 * @param {string|number} toYear - ปีปลายทาง
 * @param {string} adminEmail - Email ของ Admin
 */
function cloneRulesFromYear(fromYear, toYear, adminEmail) {
  if (!fromYear || !toYear) {
    return { success: false, error: 'fromYear and toYear are required' };
  }
  if (String(fromYear) === String(toYear)) {
    return { success: false, error: 'fromYear and toYear must be different' };
  }

  // Issue #76: read-check-insert ทั้งลำดับอยู่ใต้ lock เดียว
  return withRulesLock_(() => cloneRulesFromYearLocked_(fromYear, toYear, adminEmail));
}

function cloneRulesFromYearLocked_(fromYear, toYear, adminEmail) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(VACCINE_RULES_SHEET);
  if (!sheet) return { success: false, error: 'vaccine_rules sheet not found.' };

  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  // ตรวจสอบว่าปีปลายทางมี Rules อยู่แล้วหรือไม่
  const existingInTarget = data.slice(1).filter((row) => {
    const obj = arrayToObj(headers, row);
    return String(obj.fiscal_year) === String(toYear);
  });
  if (existingInTarget.length > 0) {
    return {
      success: false,
      error: `Target year ${toYear} already has ${existingInTarget.length} rules. Delete them first before cloning.`,
    };
  }

  // ดึง Rules ของปีต้นทาง
  const sourceRules = data.slice(1).filter((row) => {
    const obj = arrayToObj(headers, row);
    return String(obj.fiscal_year) === String(fromYear);
  });

  if (sourceRules.length === 0) {
    return { success: false, error: `No rules found for year ${fromYear}` };
  }

  // สร้าง Row ใหม่สำหรับปีปลายทาง
  const now = new Date();
  const timeZoneOf = spreadsheetTimeZoneOnce_();
  const newRows = sourceRules.map((row) => {
    const obj = arrayToObj(headers, row);
    // Issue #26 (Decision E): the clone is a NEW rule instance but preserves the source
    // lineage — the stored key when established, otherwise the SOURCE rule_id (an empty
    // stored key must never propagate as an empty lineage).
    const sourceMetricKey = establishedMetricKey_(obj.metric_key) || obj.rule_id;
    return headers.map((header) => {
      if (header === 'rule_id') return Utilities.getUuid();
      if (header === 'metric_key') return sourceMetricKey;
      if (header === 'fiscal_year') return toYear;
      if (header === 'updated_at') return now;
      if (header === 'updated_by') return adminEmail || '';
      // Issue #121: the window is copied unchanged, as ISO text even if Sheets coerced the cell
      if (BIRTH_WINDOW_COLUMNS_.includes(header))
        return normalizeBirthWindowCell_(obj[header], timeZoneOf);
      return obj[header] !== undefined ? obj[header] : '';
    });
  });

  // Issue #76: commit ทั้งบริเวณข้อมูล (แถวเดิม + แถว clone) ด้วยสี่เหลี่ยมเดียวแบบตรวจ
  // read-back — แทนการ append ท้ายชีตแบบเดิมที่พังกลางทางแล้วปีปลายทางติดค้างบางส่วน
  const commit = commitRulesRectangle_(
    sheet,
    headers,
    [...data.slice(1), ...newRows],
    data.length - 1,
  );
  if (!commit.verified) {
    logAction(
      'SYSTEM',
      adminEmail,
      'clone_vaccine_rules',
      `Commit ${commit.commitState} for ${fromYear} → ${toYear} — no success claimed`,
    );
    return {
      success: false,
      status: commit.commitState,
      error:
        commit.commitState === 'commit_failure'
          ? 'vaccine_rules clone commit failed before any value write.'
          : 'vaccine_rules clone commit could not be verified; the sheet may be partially applied — inspect before retrying.',
    };
  }

  logAction(
    'SYSTEM',
    adminEmail,
    'clone_vaccine_rules',
    `Cloned ${newRows.length} rules from year ${fromYear} to ${toYear}`,
  );

  return { success: true, cloned: newRows.length, fromYear, toYear };
}

/**
 * Seed Vaccine Rules เริ่มต้น จาก Hardcoded Logic ที่มีอยู่
 * ใช้สำหรับตั้งค่าครั้งแรก หรือเมื่อต้องการ Reset กลับไปเป็นค่า Default
 * @param {string|number} fiscalYear - ปีงบประมาณที่ต้องการ Seed
 * @param {string} adminEmail
 */
function seedVaccineRules(fiscalYear, adminEmail, force = false) {
  if (!fiscalYear) {
    return { success: false, error: 'fiscalYear is required' };
  }

  // Issue #76: read-check-commit ทั้งลำดับอยู่ใต้ lock เดียว
  return withRulesLock_(() => seedVaccineRulesLocked_(fiscalYear, adminEmail, force));
}

/**
 * Issue #121 (ADR-0008): สูตรโปลิโอเปลี่ยน 1 ก.ค. 2566 (OPV 2/4 เดือน → IPV 2/4 เดือน)
 * เด็กเกิดก่อน 1 พ.ค. 2566 อายุครบ 2 เดือนก่อนวันเปลี่ยน จึงใช้สูตรเดิม
 * (docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3.1)
 */
const POLIO_REGIMEN_CUT_OFF_ = '2023-05-01';
function oldRegimenNote_(detail, removeFromFiscalYear) {
  return (
    `สูตรโปลิโอเดิม สำหรับเด็กเกิดก่อน 1 พ.ค. 2566 (${POLIO_REGIMEN_CUT_OFF_}): ${detail} — ` +
    `ลบกฎนี้เมื่อกลุ่มอายุไม่มีเด็กเกิดก่อน 1 พ.ค. 2566 แล้ว (ตั้งแต่ปีงบ ${removeFromFiscalYear})`
  );
}
function oldPolioRegimenNote_(removeFromFiscalYear) {
  return oldRegimenNote_(
    'opv1_date/opv2_date คือวัคซีนโปลิโอเข็มที่ 1/2 ชนิดใดก็ได้ (OPV หรือ IPV) ตามลำดับของ HDC',
    removeFromFiscalYear,
  );
}
/**
 * Issue #152: สูตรเดิมมี IPV 1 เข็มที่ 4 เดือน ซึ่ง HDC เก็บใน ipv2_date
 * (docs/research/hdc-je-indicators-and-epi-schedule-2569.md §2.5)
 */
function oldPolioRegimenIpvNote_(removeFromFiscalYear) {
  return oldRegimenNote_(
    'IPV 1 เข็มที่ 4 เดือน อยู่ใน ipv2_date — HDC นับเฉพาะรหัส I12/D32/D42/D52 ไม่นับ IPV-P (401)',
    removeFromFiscalYear,
  );
}

function seedVaccineRulesLocked_(fiscalYear, adminEmail, force) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(VACCINE_RULES_SHEET);
  if (!sheet) return { success: false, error: 'vaccine_rules sheet not found. Run setup first.' };

  // ตรวจสอบว่ามี Rules ของปีนั้นอยู่แล้วหรือไม่
  const snapshot = sheet.getDataRange().getValues();
  const existing = snapshot.slice(1).filter((row) => {
    const obj = arrayToObj(snapshot[0], row);
    return String(obj.fiscal_year) === String(fiscalYear);
  });

  if (existing.length > 0 && !force) {
    return {
      success: false,
      error: `Year ${fiscalYear} already has ${existing.length} rules. Use cloneVaccineRules or delete existing rules first.`,
    };
  }

  // Issue #121: seed เขียน Birth Window ของกฎสูตรโปลิโอ — เพิ่มคอลัมน์ท้ายชีต (additive) หลังผ่านการตรวจ
  ensureBirthWindowColumns_(sheet);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  // Issue #76: force ไม่ลบทีละแถวอีกต่อไป — แถวของปีอื่นถูกเก็บไว้แล้วเขียนทับทั้งบริเวณ
  // ด้วยสี่เหลี่ยมเดียว จึงไม่มีหน้าต่าง delete→append ที่พังครึ่งทางแล้วปีนั้นหายบางส่วน
  const keptRows = data.slice(1).filter((row) => {
    const obj = arrayToObj(headers, row);
    return String(obj.fiscal_year) !== String(fiscalYear);
  });

  // ──────────────────────────────────────────────────────────
  // Default Rules
  // ──────────────────────────────────────────────────────────
  const rules = [
    // ── 1yr — View 1 (วัคซีนรายชนิด/รายเข็ม) ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'BCG',
      display_name: 'BCG',
      hdc_code: '010',
      required_fields: ['bcg_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },

    // ── HBV (เรียงตามอายุ แต่สลับฟิลด์ตามโครงสร้าง HOSxP) ──
    // hdc_code ตามตารางรหัส template HDC 2569 (docs/research/hdc-je-indicators-and-epi-schedule-2569.md §3)
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 1 (0 เดือน)',
      hdc_code: '041',
      required_fields: ['hbv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 2 (2 เดือน)',
      hdc_code: '042',
      required_fields: ['hbv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 3 (4 เดือน)',
      hdc_code: '092/D22/D52',
      required_fields: ['hbv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 4 (6 เดือน)',
      hdc_code: '043/093/D23/D53',
      required_fields: ['hbv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── DTP ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 1',
      hdc_code: '031',
      required_fields: ['dtp1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 2',
      hdc_code: '032',
      required_fields: ['dtp2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 3',
      hdc_code: '033',
      required_fields: ['dtp3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── Hib ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 1',
      hdc_code: 'D21',
      required_fields: ['hib1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 2',
      hdc_code: 'D22',
      required_fields: ['hib2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 3',
      hdc_code: 'D23',
      required_fields: ['hib3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── IPV ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 1',
      hdc_code: 'I11',
      required_fields: ['ipv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 2',
      hdc_code: 'I12',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },

    // ── OPV ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 3',
      hdc_code: '083',
      required_fields: ['opv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── MMR ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 1',
      hdc_code: '061',
      required_fields: ['mmr1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 9,
    },

    // ── PCV (นอกแผน) ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'PCV',
      display_name: 'PCV เข็ม 1',
      hdc_code: 'P11',
      required_fields: ['pcv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: false,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'PCV',
      display_name: 'PCV เข็ม 2',
      hdc_code: 'P12',
      required_fields: ['pcv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: false,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'PCV',
      display_name: 'PCV เข็ม 3',
      hdc_code: 'P13',
      required_fields: ['pcv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: false,
      target_age_months: 6,
    },

    // ── Rota (BRANCH: ได้ครบชุดชนิด 2 เข็ม หรือชุด 3 เข็ม ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'Rota',
      display_name: 'Rota เข็ม 1',
      hdc_code: 'R11/R21',
      required_fields: ['rv21_date'],
      branch_alt_fields: ['rv31_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 1,
      vaccine_group: 'Rota',
      display_name: 'Rota (ครบถ้วนตามเกณฑ์)',
      hdc_code: 'R12/R23',
      required_fields: ['rv21_date', 'rv22_date'],
      branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── 1yr — View 2 (Fully Immunized) ──
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'BCG',
      display_name: 'BCG 1 เข็ม',
      hdc_code: '010',
      required_fields: ['bcg_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },
    // ── HBV (เรียงตามอายุ แต่สลับฟิลด์ตามโครงสร้าง HOSxP) ──
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 1 (0 เดือน)',
      hdc_code: '041',
      required_fields: ['hbv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 2 (2 เดือน)',
      hdc_code: '042',
      required_fields: ['hbv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 3 (4 เดือน)',
      hdc_code: '092/D22/D52',
      required_fields: ['hbv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 4 (6 เดือน)',
      hdc_code: '043/093/D23/D53',
      required_fields: ['hbv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 1',
      hdc_code: '031',
      required_fields: ['dtp1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 2',
      hdc_code: '032',
      required_fields: ['dtp2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 3',
      hdc_code: '033',
      required_fields: ['dtp3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 1',
      hdc_code: 'D21',
      required_fields: ['hib1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 2',
      hdc_code: 'D22',
      required_fields: ['hib2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 3',
      hdc_code: 'D23',
      required_fields: ['hib3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 1',
      hdc_code: 'I11',
      required_fields: ['ipv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 2',
      hdc_code: 'I12',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 3',
      hdc_code: '083',
      required_fields: ['opv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 1',
      hdc_code: '061',
      required_fields: ['mmr1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 9,
    },

    // ── Rota (BRANCH: ได้ครบชุดชนิด 2 เข็ม หรือชุด 3 เข็ม ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota เข็ม 1',
      hdc_code: 'R11/R21',
      required_fields: ['rv21_date'],
      branch_alt_fields: ['rv31_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '1yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota (ครบถ้วนตามเกณฑ์)',
      hdc_code: 'R12/R23',
      required_fields: ['rv21_date', 'rv22_date'],
      branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── 2yr — View 1 ──
    {
      age_group: '2yr',
      view_type: 1,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 1',
      hdc_code: '061',
      required_fields: ['mmr1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 9,
    },
    {
      age_group: '2yr',
      view_type: 1,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 2',
      hdc_code: '073',
      required_fields: ['mmr2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── DTP & OPV (1 ปี 6 เดือน) ──
    {
      age_group: '2yr',
      view_type: 1,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 4',
      hdc_code: '034',
      required_fields: ['dtp4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },
    {
      age_group: '2yr',
      view_type: 1,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 4',
      hdc_code: '084',
      required_fields: ['opv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── JE / LAJE (แยกรายเข็ม Single Responsibility) ──
    // ── JE / LAJE (BRANCH: ได้ LAJE หรือครบ JE series ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '2yr',
      view_type: 1,
      vaccine_group: 'JE',
      display_name: 'LAJE/JE 1 ปี',
      hdc_code: 'J11/051',
      required_fields: ['j11_date'],
      branch_alt_fields: ['je1_date', 'je2_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 12,
    },

    // ── 2yr — View 2 ──
    // ── BCG ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'BCG',
      display_name: 'BCG 1 เข็ม',
      hdc_code: '010',
      required_fields: ['bcg_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },

    // ── HBV (เรียงตามอายุ แต่สลับฟิลด์ตามโครงสร้าง HOSxP) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 1 (0 เดือน)',
      hdc_code: '041',
      required_fields: ['hbv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 2 (2 เดือน)',
      hdc_code: '042',
      required_fields: ['hbv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 3 (4 เดือน)',
      hdc_code: '092/D22/D52',
      required_fields: ['hbv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 4 (6 เดือน)',
      hdc_code: '043/093/D23/D53',
      required_fields: ['hbv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── DTP (เช็ค 4 เข็ม: 2, 4, 6, 18 เดือน) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 1',
      hdc_code: '031',
      required_fields: ['dtp1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 2',
      hdc_code: '032',
      required_fields: ['dtp2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 3',
      hdc_code: '033',
      required_fields: ['dtp3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 4',
      hdc_code: '034',
      required_fields: ['dtp4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── Hib (เช็ค 3 เข็ม) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 1',
      hdc_code: 'D21',
      required_fields: ['hib1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 2',
      hdc_code: 'D22',
      required_fields: ['hib2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 3',
      hdc_code: 'D23',
      required_fields: ['hib3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── IPV (เช็ค 2 เข็ม) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 1',
      hdc_code: 'I11',
      required_fields: ['ipv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 2',
      hdc_code: 'I12',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },

    // ── OPV (เช็ค 4 เข็ม) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 3',
      hdc_code: '083',
      required_fields: ['opv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 4',
      hdc_code: '084',
      required_fields: ['opv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── MMR (เช็ค 2 เข็ม: 9 เดือน, 18 เดือน) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 1',
      hdc_code: '061',
      required_fields: ['mmr1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 9,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 2',
      hdc_code: '073',
      required_fields: ['mmr2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── Rota (BRANCH: ได้ครบชุดชนิด 2 เข็ม หรือชุด 3 เข็ม ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota เข็ม 1',
      hdc_code: 'R11/R21',
      required_fields: ['rv21_date'],
      branch_alt_fields: ['rv31_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota (ครบถ้วนตามเกณฑ์)',
      hdc_code: 'R12/R23',
      required_fields: ['rv21_date', 'rv22_date'],
      branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── JE / LAJE (แยกรายเข็ม Single Responsibility) ──
    // ── JE / LAJE (BRANCH: ได้ LAJE หรือครบ JE series ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '2yr',
      view_type: 2,
      vaccine_group: 'JE',
      display_name: 'LAJE/JE 1 ปี',
      hdc_code: 'J11/051',
      required_fields: ['j11_date'],
      branch_alt_fields: ['je1_date', 'je2_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 12,
    },

    // ── 3yr — View 1 ──
    // LAJE-only — ไม่อ้าง je3_date (Issue #127, docs/features.md)
    {
      age_group: '3yr',
      view_type: 1,
      vaccine_group: 'JE',
      display_name: 'LAJE เข็ม 2',
      hdc_code: 'J12',
      required_fields: ['j12_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 30,
    },

    // ── 3yr — View 2: report template ข้อ 6 (Fully Immunized) ──
    // ── BCG ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'BCG',
      display_name: 'BCG 1 เข็ม',
      hdc_code: '010',
      required_fields: ['bcg_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },

    // ── HBV (เรียงตามอายุ แต่สลับฟิลด์ตามโครงสร้าง HOSxP) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 1 (0 เดือน)',
      hdc_code: '041',
      required_fields: ['hbv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 2 (2 เดือน)',
      hdc_code: '042',
      required_fields: ['hbv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 3 (4 เดือน)',
      hdc_code: '092/D22/D52',
      required_fields: ['hbv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 4 (6 เดือน)',
      hdc_code: '043/093/D23/D53',
      required_fields: ['hbv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── DTP (เช็ค 4 เข็ม) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 1',
      hdc_code: '031',
      required_fields: ['dtp1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 2',
      hdc_code: '032',
      required_fields: ['dtp2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 3',
      hdc_code: '033',
      required_fields: ['dtp3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 4',
      hdc_code: '034',
      required_fields: ['dtp4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── Hib (เช็ค 3 เข็ม) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 1',
      hdc_code: 'D21',
      required_fields: ['hib1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 2',
      hdc_code: 'D22',
      required_fields: ['hib2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 3',
      hdc_code: 'D23',
      required_fields: ['hib3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── IPV (เช็ค 2 เข็ม) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 1',
      hdc_code: 'I11',
      required_fields: ['ipv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
      born_on_or_after: POLIO_REGIMEN_CUT_OFF_,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 2',
      hdc_code: 'I12',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
      born_on_or_after: POLIO_REGIMEN_CUT_OFF_,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV 4 เดือน (สูตรเดิม)',
      hdc_code: 'I12/D32/D42/D52',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
      born_before: POLIO_REGIMEN_CUT_OFF_,
      note: oldPolioRegimenIpvNote_('2570'),
    },

    // ── OPV (เช็ค 4 เข็ม) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'โปลิโอ เข็ม 1 (สูตรเดิม)',
      hdc_code: '',
      required_fields: ['opv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
      born_before: POLIO_REGIMEN_CUT_OFF_,
      note: oldPolioRegimenNote_('2570'),
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'โปลิโอ เข็ม 2 (สูตรเดิม)',
      hdc_code: '',
      required_fields: ['opv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
      born_before: POLIO_REGIMEN_CUT_OFF_,
      note: oldPolioRegimenNote_('2570'),
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 3',
      hdc_code: '083',
      required_fields: ['opv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 4',
      hdc_code: '084',
      required_fields: ['opv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── MMR (เช็ค 2 เข็ม) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 1',
      hdc_code: '061',
      required_fields: ['mmr1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 9,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 2',
      hdc_code: '073',
      required_fields: ['mmr2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── Rota (BRANCH: ได้ครบชุดชนิด 2 เข็ม หรือชุด 3 เข็ม ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota เข็ม 1',
      hdc_code: 'R11/R21',
      required_fields: ['rv21_date'],
      branch_alt_fields: ['rv31_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota (ครบถ้วนตามเกณฑ์)',
      hdc_code: 'R12/R23',
      required_fields: ['rv21_date', 'rv22_date'],
      branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── JE / LAJE (ALL: ครบชุด LAJE 2 เข็ม — ไม่อ้าง je3_date, Issue #127) ──
    {
      age_group: '3yr',
      view_type: 2,
      vaccine_group: 'JE',
      display_name: 'LAJE 2 เข็ม',
      hdc_code: 'J11/J12',
      required_fields: ['j11_date', 'j12_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 30,
    },

    // ── 5yr — View 1 ──
    {
      age_group: '5yr',
      view_type: 1,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 5',
      hdc_code: '035',
      required_fields: ['dtp5_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 48,
    },
    {
      age_group: '5yr',
      view_type: 1,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 5',
      hdc_code: '085',
      required_fields: ['opv5_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 48,
    },

    // ── 5yr — View 2 ──
    // ── BCG ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'BCG',
      display_name: 'BCG 1 เข็ม',
      hdc_code: '010',
      required_fields: ['bcg_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },

    // ── HBV (เรียงตามอายุ แต่สลับฟิลด์ตามโครงสร้าง HOSxP) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 1 (0 เดือน)',
      hdc_code: '041',
      required_fields: ['hbv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 0,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 2 (2 เดือน)',
      hdc_code: '042',
      required_fields: ['hbv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 3 (4 เดือน)',
      hdc_code: '092/D22/D52',
      required_fields: ['hbv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'HBV',
      display_name: 'HBV เข็ม 4 (6 เดือน)',
      hdc_code: '043/093/D23/D53',
      required_fields: ['hbv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── DTP (เช็ค 5 เข็ม: 2, 4, 6, 18 เดือน, 4 ปี) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 1',
      hdc_code: '031',
      required_fields: ['dtp1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 2',
      hdc_code: '032',
      required_fields: ['dtp2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 3',
      hdc_code: '033',
      required_fields: ['dtp3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 4',
      hdc_code: '034',
      required_fields: ['dtp4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'DTP',
      display_name: 'DTP เข็ม 5',
      hdc_code: '035',
      required_fields: ['dtp5_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 48,
    },

    // ── Hib (เช็ค 3 เข็ม) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 1',
      hdc_code: 'D21',
      required_fields: ['hib1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 2',
      hdc_code: 'D22',
      required_fields: ['hib2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'Hib',
      display_name: 'Hib เข็ม 3',
      hdc_code: 'D23',
      required_fields: ['hib3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── IPV (เช็ค 2 เข็ม) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 1',
      hdc_code: 'I11',
      required_fields: ['ipv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
      born_on_or_after: POLIO_REGIMEN_CUT_OFF_,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV เข็ม 2',
      hdc_code: 'I12',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
      born_on_or_after: POLIO_REGIMEN_CUT_OFF_,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'IPV',
      display_name: 'IPV 4 เดือน (สูตรเดิม)',
      hdc_code: 'I12/D32/D42/D52',
      required_fields: ['ipv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
      born_before: POLIO_REGIMEN_CUT_OFF_,
      note: oldPolioRegimenIpvNote_('2572'),
    },

    // ── OPV (เช็ค 5 เข็ม: 2, 4, 6, 18 เดือน, 4 ปี) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'โปลิโอ เข็ม 1 (สูตรเดิม)',
      hdc_code: '',
      required_fields: ['opv1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 2,
      born_before: POLIO_REGIMEN_CUT_OFF_,
      note: oldPolioRegimenNote_('2572'),
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'โปลิโอ เข็ม 2 (สูตรเดิม)',
      hdc_code: '',
      required_fields: ['opv2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 4,
      born_before: POLIO_REGIMEN_CUT_OFF_,
      note: oldPolioRegimenNote_('2572'),
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 3',
      hdc_code: '083',
      required_fields: ['opv3_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 6,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 4',
      hdc_code: '084',
      required_fields: ['opv4_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'OPV',
      display_name: 'OPV เข็ม 5',
      hdc_code: '085',
      required_fields: ['opv5_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 48,
    },

    // ── MMR (เช็ค 2 เข็ม) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 1',
      hdc_code: '061',
      required_fields: ['mmr1_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 9,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'MMR',
      display_name: 'MMR เข็ม 2',
      hdc_code: '073',
      required_fields: ['mmr2_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 18,
    },

    // ── Rota (BRANCH: ได้ครบชุดชนิด 2 เข็ม หรือชุด 3 เข็ม ชนิดใดชนิดหนึ่งถือว่าผ่าน) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota เข็ม 1',
      hdc_code: 'R11/R21',
      required_fields: ['rv21_date'],
      branch_alt_fields: ['rv31_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 2,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'Rota',
      display_name: 'Rota (ครบถ้วนตามเกณฑ์)',
      hdc_code: 'R12/R23',
      required_fields: ['rv21_date', 'rv22_date'],
      branch_alt_fields: ['rv31_date', 'rv32_date', 'rv33_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 6,
    },

    // ── JE / LAJE (แยกรายเข็ม Single Responsibility สำหรับเด็ก 5 ปี) ──
    // ── JE / LAJE (1 ปี BRANCH: ได้ชนิดใดชนิดหนึ่งถือว่าผ่าน; เข็ม 2 LAJE-only — ไม่อ้าง je3_date, Issue #127) ──
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'JE',
      display_name: 'LAJE/JE 1 ปี',
      hdc_code: 'J11/051',
      required_fields: ['j11_date'],
      branch_alt_fields: ['je1_date', 'je2_date'],
      logic_type: 'BRANCH',
      is_required_for_v2: true,
      target_age_months: 12,
    },
    {
      age_group: '5yr',
      view_type: 2,
      vaccine_group: 'JE',
      display_name: 'LAJE เข็ม 2',
      hdc_code: 'J12',
      required_fields: ['j12_date'],
      logic_type: 'ALL',
      is_required_for_v2: true,
      target_age_months: 30,
    },
  ];

  const now = new Date();
  // เติม date_checks เป็นค่าจริงทุก rule ตั้งแต่ seed — ไม่ต้องพึ่งการอนุมานฝั่ง frontend
  // (แหล่งที่มา: TARGET_AGE_MONTHS_BY_FIELD ผ่าน buildSeedDateChecks_)
  const seeded = rules.map((r) =>
    r.date_checks === undefined
      ? {
          ...r,
          date_checks: buildSeedDateChecks_(
            r,
            rules.filter((x) => x.age_group === r.age_group),
          ),
        }
      : r,
  );

  const rows = seeded.map((r) => {
    // Issue #104: the age written in the seed rule wins; compute only when it is absent
    const targetAge =
      r.target_age_months !== undefined ? r.target_age_months : computeTargetAgeMonths(r);
    // Issue #26 (Decision E): every seeded rule starts a NEW logical lineage — its
    // metric_key is its own freshly generated rule_id. Independently seeded/reset years
    // never recover continuity (safe split preferred over a false merge).
    const newRuleId = Utilities.getUuid();
    return headers.map((header) => {
      switch (header) {
        case 'rule_id':
          return newRuleId;
        case 'metric_key':
          return newRuleId;
        case 'fiscal_year':
          return fiscalYear;
        case 'age_group':
          return r.age_group;
        case 'view_type':
          return r.view_type;
        case 'vaccine_group':
          return r.vaccine_group || '';
        case 'display_name':
          return r.display_name || '';
        case 'hdc_code':
          return r.hdc_code || '';
        case 'required_fields':
          return JSON.stringify(r.required_fields || []);
        case 'logic_type':
          return r.logic_type;
        case 'branch_alt_fields':
          return JSON.stringify(r.branch_alt_fields || []);
        case 'is_required_for_v2':
          return r.is_required_for_v2 !== false;
        case 'is_active':
          return r.is_active !== false;
        case 'target_age_months':
          return targetAge !== null ? targetAge : '';
        case 'date_checks':
          return r.date_checks === undefined ? '' : JSON.stringify(r.date_checks);
        case 'note':
          return r.note || '';
        case 'born_on_or_after':
          return r.born_on_or_after || '';
        case 'born_before':
          return r.born_before || '';
        case 'updated_at':
          return now;
        case 'updated_by':
          return adminEmail || 'system';
        default:
          return '';
      }
    });
  });

  // Issue #76: commit สี่เหลี่ยมเดียวแบบตรวจ read-back — เขียนแถวของปีอื่นที่เก็บไว้
  // รวมกับแถว seed ในครั้งเดียว (ยังจัด '@' ให้คอลัมน์ hdc_code ทั้งคอลัมน์เช่นเดิม)
  const commit = commitRulesRectangle_(sheet, headers, [...keptRows, ...rows], data.length - 1);
  if (!commit.verified) {
    logAction(
      'SYSTEM',
      adminEmail || 'system',
      'seed_vaccine_rules',
      `Commit ${commit.commitState} for fiscal_year=${fiscalYear} — no success claimed`,
    );
    return {
      success: false,
      status: commit.commitState,
      error:
        commit.commitState === 'commit_failure'
          ? 'vaccine_rules seed commit failed before any value write.'
          : 'vaccine_rules seed commit could not be verified; the sheet may be partially applied — inspect before retrying.',
    };
  }

  logAction(
    'SYSTEM',
    adminEmail || 'system',
    'seed_vaccine_rules',
    `Seeded ${rows.length} vaccine rules for fiscal_year=${fiscalYear}`,
  );

  return { success: true, seeded: rows.length, fiscalYear };
}

/**
 * ──────────────────────────────────────────────────────────
 * Issue #59 — migrateVaccineMetricKeys (one-time, admin-only, idempotent)
 *
 * ย้ายข้อมูลเชื่อมโยงข้ามปี (Decision E) ลง storage จริงของชีต vaccine_rules
 * ที่สร้างก่อนสคีมามี metric_key: เพิ่มคอลัมน์ที่ขาด (ครั้งเดียว ต่อท้าย ไม่เรียง
 * คอลัมน์ใหม่) และเติมคีย์ที่ยังว่างด้วย rule_id ของแถวนั้นเอง เพื่อให้การ clone
 * ปีงบประมาณถัดไปและ Dashboard_Summaries ที่สร้างใหม่ persist คีย์เชิงตรรกะที่เสถียร
 *
 * ขอบเขตที่ไม่ทำ (ตั๋ว #59): ไม่ rewrite Dashboard_Summaries, ไม่คำนวณ metric ใหม่,
 * ไม่ clone ปีใหม่, ไม่แตะ semantics/updated_at/updated_by หรือเซลล์อื่นใดของ rule
 *
 * อีเมลแอดมินมาจาก session ที่ Router ตรวจแล้วฝั่งเซิร์ฟเวอร์ (ใช้เพื่อ audit เท่านั้น)
 * ค่าที่ client ส่งมาเองไม่ถูกอ่าน
 * @param {string} adminEmail - อีเมลแอดมินจาก authResult (server-derived)
 */
function migrateVaccineMetricKeys(adminEmail) {
  // Issue #76: อ่าน-ตรวจ-ตัดสิน-เขียน ทั้งลำดับเกิดภายใต้ lock เดียวเหมือน mutation อื่น
  return withRulesLock_(() => migrateVaccineMetricKeysLocked_(adminEmail));
}

const METRIC_KEY_MIGRATION_REQUIRED_HEADERS_ = ['rule_id', 'fiscal_year', 'age_group', 'view_type'];

function migrateVaccineMetricKeysLocked_(adminEmail) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(VACCINE_RULES_SHEET);
  if (!sheet || sheet.getLastRow() < 1) {
    return { success: false, error: 'vaccine_rules sheet not found. Run setup first.' };
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  // ── Prevalidation ทั้งหมดก่อน mutation แรก — ผิดข้อใดข้อหนึ่ง = fail closed โดยไม่เขียนอะไรเลย
  for (const required of METRIC_KEY_MIGRATION_REQUIRED_HEADERS_) {
    const occurrences = headers.filter((header) => header === required).length;
    if (occurrences === 0) {
      return { success: false, error: `vaccine_rules is missing required header "${required}"` };
    }
    if (occurrences > 1) {
      return { success: false, error: `vaccine_rules has duplicate required header "${required}"` };
    }
  }
  if (headers.filter((header) => header === 'metric_key').length > 1) {
    return { success: false, error: 'vaccine_rules has duplicate metric_key header' };
  }

  const idCol = headers.indexOf('rule_id');
  const fyCol = headers.indexOf('fiscal_year');
  const ageCol = headers.indexOf('age_group');
  const viewCol = headers.indexOf('view_type');
  const keyCol = headers.indexOf('metric_key');
  const appendHeader = keyCol === -1;
  const targetCol = appendHeader ? headers.length : keyCol;

  // แถว rule = แถวที่มีข้อมูลอย่างน้อยหนึ่งเซลล์ (แถว padding ว่างทั้งแถวไม่นับ)
  const ruleRows = [];
  for (let i = 1; i < data.length; i++) {
    if (data[i].some((cell) => cell !== '' && cell !== null && cell !== undefined)) {
      ruleRows.push(i);
    }
  }

  // ทุกแถว rule ต้องมี rule_id ที่ไม่ว่างและไม่ซ้ำกันทั้งชีต
  const ruleIdByRow = new Map();
  const seenRuleIds = new Map();
  for (const i of ruleRows) {
    const ruleId = data[i][idCol];
    if (ruleId === '' || ruleId === null || ruleId === undefined) {
      return {
        success: false,
        error: `vaccine_rules row ${i + 1} is non-empty but has no rule_id`,
      };
    }
    const id = String(ruleId);
    if (seenRuleIds.has(id)) {
      return {
        success: false,
        error: `duplicate rule_id "${id}" at rows ${seenRuleIds.get(id) + 1} and ${i + 1}`,
      };
    }
    seenRuleIds.set(id, i);
    ruleIdByRow.set(i, id);
  }

  // resolved key = metric_key ที่ establish ไว้ (สตริงไม่ว่าง) ไม่งั้น fallback เป็น rule_id ของแถวนั้น
  // ค่าที่ไม่ใช่สตริงในคอลัมน์ metric_key ถือว่าสคีมาชัดเจนไม่พอ — fail closed ไม่เดา
  const resolvedKeyByRow = new Map();
  const keyOwnerByScope = new Map();
  for (const i of ruleRows) {
    const stored = keyCol !== -1 ? data[i][keyCol] : undefined;
    if (stored !== '' && stored !== null && stored !== undefined && typeof stored !== 'string') {
      return {
        success: false,
        error: `vaccine_rules row ${i + 1} has a non-string metric_key value`,
      };
    }
    const resolved = establishedMetricKey_(stored) || ruleIdByRow.get(i);
    resolvedKeyByRow.set(i, resolved);
    // เอกลักษณ์เชิงตรรกะอ่านภายใน (fiscal_year, age_group, view_type) เดียวกันเท่านั้น —
    // คีย์เดียวกันข้ามปีงบประมาณคือ lineage เดียวกัน (อนุญาต) แต่ชนกันในสโคปเดียวกัน
    // คือความกำกวมที่ต้องปฏิเสธ ไม่ใช่สิ่งที่ migration จะตัดสินให้
    const scope = `${String(data[i][fyCol])}|${String(data[i][ageCol])}|${String(Number(data[i][viewCol]))}`;
    const scopedKey = `${scope}|${resolved}`;
    const owner = keyOwnerByScope.get(scopedKey);
    if (owner !== undefined) {
      return {
        success: false,
        error: `metric_key collision in fiscal_year=${String(data[i][fyCol])}, age_group=${String(data[i][ageCol])}, view_type=${String(Number(data[i][viewCol]))}: rows ${owner + 1} and ${i + 1} both resolve to "${resolved}"`,
      };
    }
    keyOwnerByScope.set(scopedKey, i);
  }

  // แผนการเขียน: เติมเฉพาะเซลล์คีย์ที่ยังว่าง; เซลล์ที่ establish แล้วไม่ถูกเขียนใหม่แม้ค่าเดิม
  const pendingWrites = [];
  let preserved = 0;
  for (const i of ruleRows) {
    const stored = keyCol !== -1 ? data[i][keyCol] : undefined;
    if (establishedMetricKey_(stored)) preserved++;
    else pendingWrites.push({ row: i + 1, value: resolvedKeyByRow.get(i) });
  }

  const commit = commitMetricKeyMigration_(
    sheet,
    data,
    targetCol,
    appendHeader,
    pendingWrites,
    resolvedKeyByRow,
    new Set(ruleRows),
  );
  if (!commit.verified) {
    logAction(
      'SYSTEM',
      adminEmail,
      'migrate_vaccine_metric_keys',
      `Commit ${commit.commitState} — no success claimed`,
    );
    return {
      success: false,
      status: commit.commitState,
      error:
        commit.commitState === 'commit_failure'
          ? 'metric_key migration failed before any value write.'
          : 'metric_key migration could not be verified; the sheet may be partially applied — inspect before retrying.',
    };
  }

  const created = appendHeader ? 1 : 0;
  logAction(
    'SYSTEM',
    adminEmail,
    'migrate_vaccine_metric_keys',
    `metric_key migration: column_created=${created}, initialized=${pendingWrites.length}, preserved=${preserved}, total=${ruleRows.length}`,
  );
  return {
    success: true,
    created,
    initialized: pendingWrites.length,
    preserved,
    total: ruleRows.length,
  };
}

/**
 * Issue #59: commit การย้ายข้อมูล metric_key ตามวินัย commit ของ Issue #76 แต่จำกัด
 * ขอบเขตที่ "คอลัมน์ identity" เท่านั้น — เขียน header ที่ขาด (ถ้ามี) และเฉพาะเซลล์คีย์
 * ที่ยังว่าง (แถวติดกันรวมเป็น range เดียว) แล้วพิสูจน์ด้วย read-back ว่า (a) คอลัมน์
 * เป้าหมายเก็บ resolved key ครบทุกแถว rule และ (b) ทุกเซลล์นอกคอลัมน์เป้าหมายเทียบ
 * snapshot ก่อนเขียนได้ทุกประการ — การเปลี่ยนแปลงใดนอกเหนือนั้นคือ commit_uncertain
 * format-throw ก่อน setValues แรก = commit_failure; throw หลังเริ่มเขียน = commit_uncertain
 */
function commitMetricKeyMigration_(
  sheet,
  snapshot,
  targetColIndex,
  appendHeader,
  pendingWrites,
  resolvedKeyByRow,
  ruleRowSet,
) {
  let valuesWriteAttempted = false;
  try {
    if (appendHeader) {
      if (sheet.getMaxColumns() < targetColIndex + 1) {
        sheet.insertColumnsAfter(sheet.getMaxColumns(), targetColIndex + 1 - sheet.getMaxColumns());
      }
      valuesWriteAttempted = true; // หลังจุดนี้ throw ไม่พิสูจน์ว่าไม่มีอะไรถูก apply
      sheet.getRange(1, targetColIndex + 1, 1, 1).setValues([['metric_key']]);
      const dataRowCount = sheet.getLastRow() - 1;
      if (dataRowCount > 0) {
        // คอลัมน์ใหม่เป็น identifier — บังคับข้อความ (วินัยเดียวกับ hdc_code) ก่อนเขียนค่า
        sheet.getRange(2, targetColIndex + 1, dataRowCount, 1).setNumberFormat('@');
      }
    }
    if (pendingWrites.length > 0) {
      valuesWriteAttempted = true;
      let groupStart = -1;
      let groupValues = [];
      const flushGroup = () => {
        sheet
          .getRange(groupStart, targetColIndex + 1, groupValues.length, 1)
          .setValues(groupValues.map((value) => [value]));
      };
      let previousRow = -2;
      for (const write of pendingWrites) {
        if (write.row !== previousRow + 1) {
          if (groupValues.length > 0) flushGroup();
          groupStart = write.row;
          groupValues = [];
        }
        groupValues.push(sanitizeSheetText(write.value));
        previousRow = write.row;
      }
      if (groupValues.length > 0) flushGroup();
    }
    SpreadsheetApp.flush();

    const after = sheet.getDataRange().getValues();
    if (appendHeader && after[0][targetColIndex] !== 'metric_key') {
      return { verified: false, commitState: 'commit_uncertain' };
    }
    const width = snapshot[0].length;
    for (let i = 1; i < snapshot.length; i++) {
      for (let j = 0; j < width; j++) {
        if (j === targetColIndex && ruleRowSet.has(i)) {
          if (!ruleCellParity_(sanitizeSheetText(resolvedKeyByRow.get(i)), after[i][j])) {
            return { verified: false, commitState: 'commit_uncertain' };
          }
        } else if (!ruleCellParity_(snapshot[i][j], after[i][j])) {
          return { verified: false, commitState: 'commit_uncertain' };
        }
      }
      // คอลัมน์ที่ append อยู่นอก snapshot (targetColIndex === width) ต้องตรวจแยก:
      // rule row อ่านกลับต้องได้ resolved key เป๊ะ ๆ และแถวที่ไม่ใช่ rule row ต้องว่าง
      if (appendHeader) {
        if (ruleRowSet.has(i)) {
          if (
            !ruleCellParity_(sanitizeSheetText(resolvedKeyByRow.get(i)), after[i][targetColIndex])
          ) {
            return { verified: false, commitState: 'commit_uncertain' };
          }
        } else if (after[i][targetColIndex] !== '') {
          return { verified: false, commitState: 'commit_uncertain' };
        }
      }
    }
    return { verified: true };
  } catch (e) {
    return {
      verified: false,
      commitState: valuesWriteAttempted ? 'commit_uncertain' : 'commit_failure',
    };
  }
}
