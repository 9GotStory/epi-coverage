import { expect, test } from './test';
import { addWorkerCookie } from './helpers';
import { seedRegistration } from './localWorker';

/** Issue #240 — from the choice of a Facility on; signing in with Google cannot run offline. */
test('ลงทะเบียนครั้งแรก: เลือกสถานบริการแล้วรอการอนุมัติ และใช้การลงทะเบียนเดิมซ้ำไม่ได้', async ({
  page,
  context,
}) => {
  const id = seedRegistration({ hoscode: '06422', hosname: 'รพ.สต. จำลอง' });
  await addWorkerCookie(context, 'epi_registration', id);
  await page.goto('/setup');

  await page.getByLabel('Facility (รพ.สต.)').selectOption({ label: '[06422] รพ.สต. จำลอง' });
  await page.getByRole('button', { name: 'Submit Request' }).click();

  await expect(page.getByRole('heading', { name: 'รอการอนุมัติ' })).toBeVisible();
  await expect(page).toHaveURL(/\/pending$/);
  expect(await context.cookies()).toEqual([]);

  await addWorkerCookie(context, 'epi_registration', id);
  await page.goto('/setup');
  await expect(page).toHaveURL(/\/login$/);
});
