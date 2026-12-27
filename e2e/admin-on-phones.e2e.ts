import { thaiCalendarDay, thaiFiscalYear } from '../src/shared/vaccine/calendarDay';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';
import { seedDefaultVaccineRules, seedEpiRecords } from './localWorker';
import { expect, test } from './test';

const FISCAL_YEAR = thaiFiscalYear(thaiCalendarDay(new Date()));
/** Records make a year available. No other spec uses this one, so it has no rules. */
const YEAR_WITHOUT_RULES = 2563;

/** The row of tabs was wider than a phone, so the whole page scrolled sideways and the last tab was out of sight. */
test('/admin แสดงแท็บครบทุกแท็บบนมือถือ โดยหน้าไม่เลื่อนไปด้านข้าง', async ({ page, context, baseURL }) => {
  test.slow(); // seeds, each a process of its own, and two widths
  await seedDefaultVaccineRules(baseURL!, FISCAL_YEAR);
  seedEpiRecords('1yr', YEAR_WITHOUT_RULES);
  await signInAs(
    context,
    syntheticUser({
      id: 'e2e-phone-admin',
      google_id: 'e2e-phone-admin',
      email: 'e2e-phone-admin@example.test',
      role: 'superadmin',
    }),
  );
  const chooseYear = async (year: number) => {
    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: String(year) }).click();
  };

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin');
    const fits = async (what: string) =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        `${what} at ${width}px`,
      ).toBeLessThanOrEqual(0);

    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(4);
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });

    // Each has to be loaded before it is measured
    await expect(page.getByText('e2e-phone-admin@example.test')).toBeVisible();
    await fits('Users');
    await page.getByRole('tab', { name: 'สถานบริการ' }).click();
    await expect(page.getByRole('button', { name: 'เพิ่มสถานบริการ' })).toBeVisible();
    await fits('Facilities');
    await page.getByRole('tab', { name: 'ประวัติการใช้งาน' }).click();
    await expect(page.getByText('การสำรองข้อมูล', { exact: true })).toBeVisible();
    await fits('Audit Log');
    await page.getByRole('tab', { name: 'จัดการเกณฑ์วัคซีน' }).click();
    await chooseYear(FISCAL_YEAR);
    await expect(page.getByRole('button', { name: /^บันทึกการแก้ไขทั้งหมด/ })).toBeVisible();
    await fits('Vaccine Rules');
    await chooseYear(YEAR_WITHOUT_RULES);
    await expect(page.getByRole('button', { name: /^คัดลอกเกณฑ์จากปี/ })).toBeVisible();
    await fits('Vaccine Rules of a year that has none');
  }
});
