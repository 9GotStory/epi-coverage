import { utils, write } from 'xlsx';
import { thaiCalendarDay, thaiFiscalYear } from '../src/shared/vaccine/calendarDay';
import { importHistoryAnswerSchema } from '../src/shared/imports';
import { epiRecordsAnswerSchema } from '../src/shared/epiRecords';
import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { mockGasApi, signInAs } from './helpers';

/** Issues #247, #248 — an administrator imports workbooks into the real Worker and D1. All data is synthetic. */

/** Next year: no other spec has records there. */
const FISCAL_YEAR = thaiFiscalYear(thaiCalendarDay(new Date())) + 1;
const SCOPE = `${FISCAL_YEAR}/1yr`;
const birthYear = FISCAL_YEAR - 543 - 1;

/** As Excel saves it: codes are numbers without their leading zeroes, dates are date cells. */
function workbook(children: { cid: number; lname: string }[]) {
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
    name: 'EPI-1YEAR.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer),
  };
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
  await mockGasApi(page, {}); // the Dashboard Summary step is still on GAS (Issue #252)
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
});
