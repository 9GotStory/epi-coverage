import { thaiCalendarDay, thaiFiscalYear } from '../src/shared/vaccine/calendarDay';
import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';
import { seedDefaultVaccineRules, seedEpiRecords } from './localWorker';

/**
 * The four Age Group pages for a `user`, with records, rules and As-of Date from the real Worker and D1
 * (Issues #80, #93, #245). What each synthetic child stands for: scripts/syntheticRecords.ts.
 */
test.use({ timezoneId: 'Asia/Bangkok' });

/** The pages open on the current Fiscal Year. */
const FISCAL_YEAR = thaiFiscalYear(thaiCalendarDay(new Date()));

test.beforeAll(async ({ baseURL }) => {
  await seedDefaultVaccineRules(baseURL!, FISCAL_YEAR);
});

for (const [ageGroup, unknownInView1] of [
  ['1yr', true], // the only View 1 with Hib rules
  ['2yr', false],
  ['3yr', false],
  ['5yr', false],
] as const) {
  test(`${ageGroup}: records of the own Facility, View 1, View 2 and the As-of Date`, async ({
    page,
    context,
  }) => {
    seedEpiRecords(ageGroup, FISCAL_YEAR, '2026-10-31T05:30:00.000Z');
    await signInAs(context, syntheticUser());
    await page.goto(`/dashboard/epi-${ageGroup}`);
    const childNamed = (name: string) => page.getByRole('row').filter({ hasText: name });

    // View 1
    await expect(page.getByText(/^ข้อมูล ณ 31 ต\.ค\. 2569.*12:30 น\.$/)).toBeVisible();
    await expect(page.getByText('แสดง 5 จาก 5 คน')).toBeVisible(); // of the 8 or 9 stored
    await expect(page.getByRole('columnheader')).toHaveText([
      'สถานบริการ',
      'CID',
      'ชื่อ-สกุล',
      'วันเกิด',
      'ที่อยู่',
      'ประเภทพื้นที่',
      'ผลการประเมิน',
      'วัคซีนตามกลุ่มอายุ',
    ]);
    await page.getByText('รายการและขอบเขตการประเมิน').click();
    await expect(page.getByRole('listitem').filter({ hasText: 'HDC:' }).first()).toBeVisible();
    const complete = childNamed('เด็กจำลอง1 ครบ');
    await expect(complete).toContainText('06422 รพ.สต. จำลอง');
    await expect(complete).toContainText('0000000000001');
    await expect(complete.getByText('ครบ', { exact: true })).toBeVisible();
    await expect(childNamed('ขาดเข็ม').getByText('ไม่ครบ', { exact: true })).toBeVisible();
    await expect(
      childNamed('ไม่มีคอลัมน์').getByText(unknownInView1 ? 'ไม่ครบ' : 'ครบ', { exact: true }),
    ).toBeVisible();

    // View 2
    await page.getByRole('button', { name: 'มุมมองที่ 2 (Fully Immunized)' }).click();
    await expect(page.getByText(/^ข้อมูล ณ วันที่ 31 ต\.ค\. 2569.*12:30 น\.$/)).toBeVisible();
    await expect(page.getByRole('columnheader')).toHaveText([
      'สถานบริการ',
      'CID',
      'ที่อยู่',
      'ประเภทพื้นที่',
      'ชื่อ-สกุล',
      'วันเกิด',
      'ผลตามกฎ',
      'ผลจาก HDC (ประกอบ)',
      'ประวัติวัคซีน',
    ]);
    for (const [name, status, mismatch] of [
      ['เด็กจำลอง1 ครบ', 'ผ่าน', false],
      ['ขาดเข็ม', 'ไม่ผ่าน', false],
      ['วันที่ซ้ำ', 'ตรวจสอบประวัติ', false],
      ['ผลขัดกัน', 'ไม่ผ่าน', true],
      ['ไม่มีคอลัมน์', 'ประเมินไม่ได้', false],
    ] as const) {
      const child = childNamed(name);
      await expect(child.getByRole('cell').nth(6).locator('.rounded-full')).toHaveText(status);
      await expect(child.getByText('ผลไม่ตรงกับ HDC')).toHaveCount(mismatch ? 1 : 0);
    }
    await childNamed('ไม่มีคอลัมน์').getByRole('button', { name: 'ดูประวัติ' }).click();
    await expect(
      page.getByRole('dialog').getByText('ไฟล์ไม่มีคอลัมน์ / ยังไม่มีข้อมูลต้นทาง').first(),
    ).toBeVisible();
  });
}

test('an admin at the District Office sees the records of every Facility', async ({
  page,
  context,
}) => {
  seedEpiRecords('1yr', FISCAL_YEAR, '2026-10-31T05:30:00.000Z');
  const admin = { id: 'e2e-district', google_id: 'e2e-district', email: 'e2e-d@example.test' };
  await signInAs(context, syntheticUser({ ...admin, role: 'admin', hoscode: '00588' }));
  await page.goto('/dashboard/epi-1yr');

  await expect(page.getByText('แสดง 8 จาก 8 คน')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'เลขปิดบัง' })).toContainText('000000*******');
});
