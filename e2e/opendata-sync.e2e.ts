import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';
import { seedOpenDataSync } from './localWorker';

/**
 * Issue #254 — "sync OpenData now" against the real Worker and D1. The button is never pressed here: the Worker
 * would ask the real MOPH. src/worker/openDataSyncNow.test.ts starts syncs, with MOPH faked.
 */
test('เฉพาะ superadmin เห็นปุ่มซิงค์ OpenData และเห็นผลเมื่อรอบที่กำลังทำงานจบ', async ({ page, context }) => {
  test.slow(); // each seed starts a process of its own
  const button = page.getByRole('button', { name: 'ซิงค์ HDC OpenData ตอนนี้' });
  const as = (role: 'admin' | 'superadmin') =>
    syntheticUser({
      id: `e2e-sync-${role}`,
      google_id: `e2e-sync-${role}`,
      email: `e2e-sync-${role}@example.test`,
      role,
    });
  const openAuditLog = async () => {
    await page.goto('/admin');
    await page.getByRole('tab', { name: 'ประวัติการใช้งาน' }).click();
    await expect(page.getByPlaceholder('ค้นหาประวัติจากอีเมล...')).toBeVisible();
  };

  await signInAs(context, as('admin'));
  await openAuditLog();
  await expect(button).toHaveCount(0);

  seedOpenDataSync({ running: true });
  await signInAs(context, as('superadmin'));
  await openAuditLog();
  await expect(page.getByText(/กำลังซิงค์ข้อมูลจากกระทรวงสาธารณสุข/)).toBeVisible();
  await expect(button).toBeDisabled();

  seedOpenDataSync({ finishedAt: new Date().toISOString() });
  await expect(page.getByText(/สำเร็จ 9 จาก 10 ชุดข้อมูล/)).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(page.getByRole('cell', { name: 'sync_opendata' }).first()).toBeVisible();
});
