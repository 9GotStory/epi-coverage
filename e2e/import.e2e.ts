import type { Page } from '@playwright/test';
import { BlobReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { utils, write } from 'xlsx';
import { dashboardSummariesAnswerSchema } from '../src/shared/dashboardSummaries';
import { thaiCalendarDay, thaiFiscalYear } from '../src/shared/vaccine/calendarDay';
import { importHistoryAnswerSchema } from '../src/shared/imports';
import { epiRecordsAnswerSchema } from '../src/shared/epiRecords';
import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';

/** Issues #247–#249 — an administrator imports workbooks into, and undoes an Import in, the real Worker and D1. All data is synthetic. */

/**
 * No other spec has records there. It is an old year because an Import also writes Dashboard Summaries, and
 * the comparison page (dashboard.e2e.ts) opens on the latest two years that have any.
 */
const FISCAL_YEAR = thaiFiscalYear(thaiCalendarDay(new Date())) - 2;
const SCOPE = `${FISCAL_YEAR}/1yr`;
const birthYear = FISCAL_YEAR - 543 - 1;

/** As Excel saves it: codes are numbers without their leading zeroes, dates are date cells. */
function workbook(children: { cid: number; lname: string }[], age: 1 | 2 = 1) {
  const birthYear = FISCAL_YEAR - 543 - age;
  const book = utils.book_new();
  const rows = children.map(({ cid, lname }) => ({
    hoscode: 588,
    hosname: 'รพ.สต. จำลอง',
    pid: cid,
    cid,
    name: 'เด็กนำเข้า',
    lname,
    sex: 1,
    birth: new Date(birthYear, 2, 1),
    bcg_date: new Date(birthYear, 2, 2),
    bcg_hospcode: 6422,
  }));
  utils.book_append_sheet(book, utils.json_to_sheet(rows), 'HDC');
  return {
    name: `EPI-${age}YEAR.xlsx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer),
  };
}

/** How many children the Dashboard counts for the whole year, or `undefined` when it has no summary. */
async function summaryTotal(page: Page, ageGroup: '1yr' | '2yr') {
  const path = `/api/dashboard-summaries?fiscal_years=${FISCAL_YEAR}&period=all`;
  const { summaries } = dashboardSummariesAnswerSchema.parse(
    await (await page.request.get(path)).json(),
  );
  return summaries.find(({ age_group }) => age_group === ageGroup)?.summary.total;
}

test('admin ตรวจสอบไฟล์ ยืนยัน และนำเข้าครั้งเดียว แม้คำตอบแรกหายระหว่างทาง', async ({ page, context }) => {
  await signInAs(
    context,
    syntheticUser({
      id: 'e2e-import-admin',
      google_id: 'e2e-import-admin-sub',
      email: 'e2e-import-admin@example.test',
      hoscode: '00588',
      role: 'admin',
    }),
  );
  const batches = async () =>
    importHistoryAnswerSchema.parse(await (await page.request.get(`/api/imports/${SCOPE}`)).json())
      .batches;
  const examine = async (children: Parameters<typeof workbook>[0], mode = 'merge') => {
    await page.locator('input[type="file"]').setInputFiles(workbook(children));
    await page.getByRole('combobox', { name: 'วิธีปรับปรุงข้อมูล' }).selectOption(mode);
    await page.getByRole('button', { name: /ตรวจสอบก่อนนำเข้า/ }).click();
  };
  const confirm = page.getByRole('button', { name: 'ยืนยันนำเข้า' });

  await page.goto('/upload');
  await page.getByRole('combobox', { name: 'ปีงบประมาณ', exact: true }).selectOption({
    label: `ปีงบประมาณ ${FISCAL_YEAR}`,
  });

  // A safe file. The Worker writes the Batch, but its first answer never reaches the browser
  await examine([
    { cid: 1, lname: 'หนึ่ง' },
    { cid: 2, lname: 'สอง' },
  ]);
  await expect(
    page.getByRole('heading', { name: `เด็ก 1 ปี · ปีงบประมาณ ${FISCAL_YEAR}` }),
  ).toBeVisible();
  expect(await batches()).toEqual([]);
  expect(await summaryTotal(page, '1yr')).toBeUndefined();
  let confirmations = 0;
  await page.route(`**/api/imports/${SCOPE}/*`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    confirmations += 1;
    if (confirmations > 1) return route.fallback();
    expect((await route.fetch()).status()).toBe(200);
    return route.abort('connectionreset');
  });
  await confirm.click();
  await expect(page.getByText('นำเข้าข้อมูลสำเร็จ')).toBeVisible();
  await expect(page.getByText(/ประมวลผลข้อมูลสำเร็จจำนวน 2 รายการ/)).toBeVisible();
  expect(confirmations).toBe(2);
  const [batch, ...others] = await batches();
  expect(others).toEqual([]);
  expect(batch).toMatchObject({ inserted: 2, updated: 0, deactivated: 0, hoscodes: ['00588'] });

  const stored = epiRecordsAnswerSchema.parse(
    await (await page.request.get(`/api/epi-records/${SCOPE}`)).json(),
  );
  expect(stored.as_of).toBe(batch.imported_at);
  expect(stored.records[0]).toMatchObject({
    hoscode: '00588',
    cid: '0000000000001',
    birth: `${birthYear}-03-01`,
    fields: { bcg_date: `${birthYear}-03-02`, bcg_hospcode: '06422' },
  });

  expect(await summaryTotal(page, '1yr')).toBe(2);

  // A file that matches no current child needs the number typed
  await examine([{ cid: 3, lname: 'สาม' }]);
  await expect(page.getByText(/หน่วยบริการ 00588 มีเด็กเดิมอยู่/)).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/พิมพ์ตัวเลข 1 /).fill('1');
  await confirm.click();
  await expect(page.getByText(/ประมวลผลข้อมูลสำเร็จจำนวน 1 รายการ/)).toBeVisible();
  expect(await batches()).toHaveLength(2);

  // A Full-File Sync deactivates the child that is not in the file: one of three, so the number is typed
  await examine(
    [
      { cid: 1, lname: 'หนึ่ง' },
      { cid: 2, lname: 'สอง' },
    ],
    'sync',
  );
  await expect(page.getByText(/จะปิดสถานะเด็กเดิม 1 จาก 3 คน/)).toBeVisible();
  await page.getByLabel(/พิมพ์ตัวเลข 1 /).fill('1');
  await confirm.click();
  await expect(page.getByText(/ประมวลผลข้อมูลสำเร็จจำนวน 2 รายการ/)).toBeVisible();
  expect((await batches())[0]).toMatchObject({ mode: 'sync', updated: 2, deactivated: 1 });
  const left = epiRecordsAnswerSchema.parse(
    await (await page.request.get(`/api/epi-records/${SCOPE}`)).json(),
  );
  expect(left.records.map(({ cid }) => cid)).toEqual(['0000000000001', '0000000000002']);
  expect(await summaryTotal(page, '1yr')).toBe(2);

  // Summary Regeneration gives the same numbers again and names the Age Groups without data
  // Pressed again when it fails: another spec that seeds the same SQLite file at that moment locks it, which
  // one D1 database does not do to itself. A regeneration that keeps failing still fails here
  await expect(async () => {
    await page.getByRole('button', { name: 'ประมวลผล Dashboard ใหม่ทั้งหมด' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'ประมวลผล' }).click();
    await expect(page.getByText(/เด็ก 5 ปี ไม่มีข้อมูลปีนี้ จึงไม่มีสรุป/)).toBeVisible({
      timeout: 3000,
    });
  }).toPass({ timeout: 12_000 });
  expect(await summaryTotal(page, '1yr')).toBe(2);
});

test('admin ย้อนการซิงค์ไฟล์ผิดได้ครบในครั้งเดียว แม้คำตอบหายระหว่างทาง', async ({ page, context }) => {
  await signInAs(
    context,
    syntheticUser({
      id: 'e2e-undo-admin',
      google_id: 'e2e-undo-admin-sub',
      email: 'e2e-undo-admin@example.test',
      hoscode: '00588',
      role: 'admin',
    }),
  );
  const scope = `${FISCAL_YEAR}/2yr`;
  const activeCids = async () =>
    epiRecordsAnswerSchema
      .parse(await (await page.request.get(`/api/epi-records/${scope}`)).json())
      .records.map(({ cid }) => Number(cid));

  await page.goto('/upload');
  const importFile = async (cids: number[], typed?: string) => {
    const children = cids.map((cid) => ({ cid, lname: 'จำลอง' }));
    await page.locator('input[type="file"]').setInputFiles(workbook(children, 2));
    await page.getByRole('combobox', { name: 'วิธีปรับปรุงข้อมูล' }).selectOption('sync');
    await page.getByRole('button', { name: /ตรวจสอบก่อนนำเข้า/ }).click();
    if (typed) await page.getByLabel(new RegExp(`พิมพ์ตัวเลข ${typed} `)).fill(typed);
    await page.getByRole('button', { name: 'ยืนยันนำเข้า' }).click();
    await expect(
      page.getByText(`ประมวลผลข้อมูลสำเร็จจำนวน ${cids.length} รายการ`, { exact: false }),
    ).toBeVisible();
  };
  await page.getByRole('combobox', { name: 'ปีงบประมาณ', exact: true }).selectOption({
    label: `ปีงบประมาณ ${FISCAL_YEAR}`,
  });
  await page.getByRole('button', { name: 'เด็ก 2 ปี' }).click();
  await importFile([1, 2]);
  await importFile([11, 12, 13], '2'); // the wrong file: it matches nobody
  expect(await activeCids()).toEqual([11, 12, 13]);
  expect(await summaryTotal(page, '2yr')).toBe(3);

  await page.getByRole('combobox', { name: 'กลุ่มอายุที่จะย้อนการนำเข้า' }).selectOption('เด็ก 2 ปี');
  const undoYear = page.getByRole('combobox', { name: 'ปีงบประมาณที่จะย้อนการนำเข้า' });
  await undoYear.selectOption(`ปีงบประมาณ ${FISCAL_YEAR}`);
  const undo = page.getByRole('region', { name: 'ย้อนการนำเข้าล่าสุด' });
  await expect(undo.getByRole('row', { name: '00588 3 2' })).toBeVisible();
  await expect(undo.getByText('e2e-undo-admin@example.test')).toBeVisible();
  expect(await activeCids()).toEqual([11, 12, 13]); // the preview writes nothing

  // The Worker undoes the Batch, but its answer never reaches the browser
  let undos = 0;
  await page.route(`**/api/imports/${scope}/*/undo`, async (route) => {
    undos += 1;
    expect((await route.fetch()).status()).toBe(200);
    return route.abort('connectionreset');
  });
  await undo.getByRole('button', { name: 'ยืนยันย้อนการนำเข้า' }).click();
  await expect(undo.getByText('ปิดสถานะ 3 รายการ · เปิดสถานะคืน 2 รายการ')).toBeVisible();
  expect(undos).toBe(1);
  expect(await activeCids()).toEqual([1, 2]);
  expect(await summaryTotal(page, '2yr')).toBe(2);

  // One step only: the Import before it stays
  await page.reload();
  await page.getByRole('combobox', { name: 'กลุ่มอายุที่จะย้อนการนำเข้า' }).selectOption('เด็ก 2 ปี');
  await undoYear.selectOption(`ปีงบประมาณ ${FISCAL_YEAR}`);
  await expect(undo.getByText(/การนำเข้าล่าสุดถูกย้อนไปแล้ว/)).toBeVisible();
  await expect(undo.getByRole('button')).toHaveCount(0);
});

/** The happy path needs the password, which is a secret of the machine: src/worker/encryptedZip.test.ts has it. */
test('admin ส่งไฟล์ ZIP เข้ารหัสได้โดยไม่ต้องใส่รหัสผ่าน และเห็นเหตุผลเมื่อระบบเปิดไฟล์ไม่ได้', async ({
  page,
  context,
}) => {
  await signInAs(
    context,
    syntheticUser({
      id: 'e2e-zip-admin',
      google_id: 'e2e-zip-admin-sub',
      email: 'e2e-zip-admin@example.test',
      hoscode: '00588',
      role: 'admin',
    }),
  );
  const { name, buffer } = workbook([{ cid: 1, lname: 'จำลอง' }]);
  const zip = new ZipWriter(new Uint8ArrayWriter(), { password: 'a password nobody has set' });
  await zip.add(name, new BlobReader(new Blob([buffer])));

  await page.goto('/upload');
  await page
    .getByRole('combobox', { name: 'ปีงบประมาณ', exact: true })
    .selectOption({ label: `ปีงบประมาณ ${FISCAL_YEAR}` });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'EPI-1YEAR.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(await zip.close()),
  });
  await expect(page.getByText(/ไม่มีตัวอย่างข้อมูลของไฟล์ ZIP เข้ารหัส/)).toBeVisible();
  await page.getByRole('button', { name: 'ตรวจสอบก่อนนำเข้า' }).click();

  await expect(page.getByText(/รหัสผ่าน ZIP ที่ตั้งไว้ในระบบเปิดไฟล์นี้ไม่ได้/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'ยืนยันนำเข้า' })).toHaveCount(0);
});
