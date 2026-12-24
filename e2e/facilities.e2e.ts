import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';

/** Issue #242 — the Facility screen of an admin against the real Worker and D1. */
test('admin เพิ่มสถานบริการแล้วปิดใช้งาน: รหัสคงเลข 0 นำหน้า และมีบันทึกใน Audit Log', async ({
  page,
  context,
}) => {
  const admin = syntheticUser({
    id: 'e2e-facility-admin',
    google_id: 'e2e-facility-admin-sub',
    email: 'e2e-facility-admin@example.test',
    role: 'admin',
  });
  await signInAs(context, admin);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'สถานบริการ' }).click();

  const add = async (code: string) => {
    await page.getByLabel(/^รหัสสถานบริการ/).fill(code);
    await page.getByLabel('ชื่อสถานบริการ', { exact: true }).fill('รพ.สต. เพิ่มใหม่');
    await page.getByRole('button', { name: 'บันทึกสถานบริการ' }).click();
  };
  await page.getByRole('button', { name: 'เพิ่มสถานบริการ' }).click();
  await add('7001');
  await expect(page.getByText('รหัสสถานบริการต้องเป็นตัวเลข 5 หลัก รวมเลข 0 นำหน้า')).toBeVisible();
  await add('07001');

  await page.getByPlaceholder('ค้นหาชื่อสถานบริการ...').fill('รพ.สต. เพิ่มใหม่');
  const row = page.getByRole('row').filter({ hasText: '07001' });
  await expect(row.getByText('เปิดใช้งาน')).toBeVisible();
  await row.getByRole('switch').click();
  await page.getByRole('button', { name: 'ยืนยันการปิด' }).click();

  await page.getByPlaceholder('ค้นหาชื่อสถานบริการ...').fill('รพ.สต. เพิ่มใหม่');
  await expect(row.getByText('ปิดชั่วคราว')).toBeVisible();

  await page.getByRole('tab', { name: 'ประวัติการใช้งาน' }).click();
  await page.getByPlaceholder('ค้นหาประวัติจากอีเมล...').fill(admin.email);
  await expect(page.getByText('Added facility 07001 - รพ.สต. เพิ่มใหม่')).toBeVisible();
  await expect(
    page.getByText('Updated facility 07001 - รพ.สต. เพิ่มใหม่ (Active: false)'),
  ).toBeVisible();
});
