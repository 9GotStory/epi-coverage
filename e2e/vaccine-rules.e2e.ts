import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';
import { seedEpiRecords } from './localWorker';

/** Issues #243, #244, #246 — the Vaccine Rules screen of an admin against the real Worker and D1. */
test('admin สร้างเกณฑ์เริ่มต้นของปีหนึ่ง คัดลอกไปปีถัดไป แล้วแก้และลบเกณฑ์', async ({ page, context }) => {
  test.slow(); // one long flow after three seeds, each a process of its own: over 30 s on a busy machine
  const admin = syntheticUser({
    id: 'e2e-rules-admin',
    google_id: 'e2e-rules-admin-sub',
    email: 'e2e-rules-admin@example.test',
    role: 'admin',
  });
  await signInAs(context, admin);
  // Records make a year available. No other spec stores rules in these two.
  seedEpiRecords('1yr', 2561);
  seedEpiRecords('1yr', 2562);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'จัดการเกณฑ์วัคซีน' }).click();

  const chooseYear = async (year: number) => {
    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: String(year) }).click();
  };
  const bcg = page.getByRole('row').filter({ hasText: 'HDC: 010' });

  await chooseYear(2561);
  await expect(page.getByText('ยังไม่มีเกณฑ์วัคซีนสำหรับปี 2561')).toBeVisible();
  await page.getByRole('button', { name: 'สร้างเกณฑ์เริ่มต้น (Default Rules)' }).click();
  await expect(bcg).toHaveCount(2); // View 1 and View 2

  await chooseYear(2562);
  await page.getByRole('button', { name: 'คัดลอกเกณฑ์จากปี 2561' }).click();
  await expect(bcg).toHaveCount(2);

  // Issue #246: what the Worker suggests is what the default rules start with
  const chooseTool = async (name: RegExp) => {
    await page.getByRole('button', { name: 'เครื่องมือจัดการเกณฑ์' }).click();
    await page.getByRole('menuitem', { name }).click();
  };
  await chooseTool(/อัปเดตอายุเป้าหมาย/);
  await expect(page.getByText('อายุเป้าหมายทุกเกณฑ์ถูกตั้งค่าไว้ตรงกับค่าเริ่มต้นอยู่แล้ว')).toBeVisible();
  await chooseTool(/อัปเดตคู่เข็มตรวจวันที่/);
  await expect(page.getByText('คู่เข็มตรวจวันที่ทุกเกณฑ์ตรงกับค่าเริ่มต้นอยู่แล้ว')).toBeVisible();

  await page.getByRole('button', { name: 'แก้ไขเกณฑ์ MMR เข็ม 1' }).first().click();
  await page.getByLabel('ชื่อแสดงผล (Display Name)').fill('MMR เข็มแรก');
  await page.getByRole('button', { name: 'ตกลง (บันทึกฉบับร่าง)' }).click();
  await page.getByRole('button', { name: 'ลบเกณฑ์ BCG 1 เข็ม' }).first().click();
  await page.getByRole('button', { name: 'บันทึกการแก้ไขทั้งหมด (Batch Save)' }).click();
  await page.getByRole('button', { name: 'ยืนยันการบันทึก' }).click();
  await expect(page.getByText('บันทึกข้อมูลกฎสำเร็จแล้ว!')).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'จัดการเกณฑ์วัคซีน' }).click();
  await chooseYear(2562);
  await expect(page.getByRole('button', { name: 'แก้ไขเกณฑ์ MMR เข็มแรก' })).toBeVisible();
  await expect(bcg).toHaveCount(1);
  await chooseYear(2561);
  await expect(bcg).toHaveCount(2);

  await page.getByRole('tab', { name: 'ประวัติการใช้งาน' }).click();
  await page.getByPlaceholder('ค้นหาประวัติจากอีเมล...').fill(admin.email);
  await expect(page.getByText('Seeded 117 vaccine rules for fiscal_year=2561')).toBeVisible();
  await expect(page.getByText('Cloned 117 rules from year 2561 to 2562')).toBeVisible();
  const saved = page.getByText(/Batch saved \d+ rules for fiscal_year=2562, age_group=1yr/);
  // Issue #277: the event says what was edited, and is readable without scrolling sideways
  await expect(saved).toContainText('"changes":{"display_name":["MMR เข็ม 1","MMR เข็มแรก"]}');
  const { x, width } = (await saved.boundingBox())!;
  expect(x + width).toBeLessThanOrEqual(page.viewportSize()!.width);
});
