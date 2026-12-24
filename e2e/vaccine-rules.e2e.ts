import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { mockGasApi, signInAs } from './helpers';

/** Issue #243 — the Vaccine Rules screen of an admin against the real Worker and D1. */
test('admin สร้างเกณฑ์เริ่มต้นของปีหนึ่ง แล้วคัดลอกไปปีถัดไป', async ({ page, context }) => {
  const admin = syntheticUser({
    id: 'e2e-rules-admin',
    google_id: 'e2e-rules-admin-sub',
    email: 'e2e-rules-admin@example.test',
    role: 'admin',
  });
  await signInAs(context, admin);
  // Years that no other spec stores rules in
  await mockGasApi(page, { getAvailableYears: () => [2561, 2562] });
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

  await page.getByRole('tab', { name: 'ประวัติการใช้งาน' }).click();
  await page.getByPlaceholder('ค้นหาประวัติจากอีเมล...').fill(admin.email);
  await expect(page.getByText('Seeded 117 vaccine rules for fiscal_year=2561')).toBeVisible();
  await expect(page.getByText('Cloned 117 rules from year 2561 to 2562')).toBeVisible();
});
