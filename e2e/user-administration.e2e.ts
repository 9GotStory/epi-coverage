import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';
import { seedFacility, seedSession } from './localWorker';

/** Issue #241 — the screens of an admin against the real Worker and D1. */
test('admin ย้ายสังกัดแล้วระงับสิทธิ์ผู้ใช้: รหัสคงเลข 0 นำหน้า ผู้ใช้หลุดจากระบบ และมีบันทึกใน Audit Log', async ({
  page,
  context,
  request,
}) => {
  test.slow(); // each of the three seeds starts a process of its own
  seedFacility({ hoscode: '00588', hosname: 'สสอ. จำลอง' });
  const staff = syntheticUser({
    id: 'e2e-managed-user',
    google_id: 'e2e-managed-sub',
    email: 'e2e-managed@example.test',
    name: 'ผู้ใช้ ถูกจัดการ',
  });
  const staffCookie = `__Host-epi_session=${seedSession(staff)}`;
  const admin = syntheticUser({
    id: 'e2e-admin',
    google_id: 'e2e-admin-sub',
    email: 'e2e-admin@example.test',
    role: 'admin',
  });
  await signInAs(context, admin);
  await page.goto('/admin');

  await page.getByPlaceholder('ค้นหาชื่อผู้ใช้งาน...').fill(staff.name);
  const row = page.getByRole('row').filter({ hasText: staff.email });
  await row.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name: 'ย้ายสังกัด / เปลี่ยน รพ.สต.' }).click();
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: '[00588] สสอ. จำลอง' }).click();
  await page.getByRole('button', { name: 'บันทึกการเปลี่ยนแปลง' }).click();
  await expect(page.getByText('ย้ายสังกัดผู้ใช้งานเรียบร้อยแล้ว')).toBeVisible();

  await page.getByPlaceholder('ค้นหาชื่อผู้ใช้งาน...').fill(staff.name);
  await expect(row.getByText('00588')).toBeVisible();
  await row.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('menuitem', { name: 'ระงับสิทธิ์ / ปฏิเสธ' }).click();
  await page.getByRole('button', { name: 'ระงับสิทธิ์', exact: true }).click();
  await expect(row.getByText('ระงับสิทธิ์')).toBeVisible();

  const ended = await request.get('/api/session', { headers: { Cookie: staffCookie } });
  expect(ended.status()).toBe(401);

  await page.getByRole('tab', { name: 'ประวัติการใช้งาน' }).click();
  await page.getByPlaceholder('ค้นหาประวัติจากอีเมล...').fill(admin.email);
  await expect(page.getByText(`Updated ${staff.email} status to rejected`)).toBeVisible();
  await expect(page.getByText(`Updated ${staff.email} facility to 00588`)).toBeVisible();
});
