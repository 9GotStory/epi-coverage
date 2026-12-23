import { expect, test } from './test';
import { mockGasApi, signInAs } from './helpers';
import { syntheticUser } from './fixtures';

test.describe('หน้า login (ไม่มีตัวตน)', () => {
  test('แสดงหน้า login พร้อมลิงก์ Google — ไม่วิ่งเข้าสู่ระบบเอง', async ({ page }) => {
    await page.goto('/login');

    await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
      'href',
      '/api/auth/google',
    );
    await expect(page).toHaveURL(/\/login/);
  });

  test('หน้าที่ต้องเข้าสู่ระบบพามาหน้า login และจำหน้าที่จะกลับไป', async ({ page }) => {
    await page.goto('/admin');

    await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
      'href',
      '/api/auth/google?returnTo=%2Fadmin',
    );
  });
});

test.describe('Session จาก D1 ของ Worker ในเครื่อง', () => {
  test('script ในหน้าอ่าน Session ไม่ได้ · ออกจากระบบแล้วแท็บอื่นได้ Session End', async ({
    page,
    context,
  }) => {
    await signInAs(context, syntheticUser({ id: 'e2e-sign-out', google_id: 'e2e-sign-out' }));
    const otherTab = await context.newPage();
    for (const tab of [page, otherTab]) {
      await mockGasApi(tab, {});
      await tab.goto('/dashboard');
      await expect(tab.getByText('ผู้ทดสอบ จำลอง')).toBeVisible();
    }
    expect(await page.evaluate(() => document.cookie + JSON.stringify(localStorage))).toBe('{}');

    await page.getByTitle('Sign Out').click();
    await page.getByRole('button', { name: 'ออกจากระบบ' }).click();

    await expect(page.getByRole('link', { name: 'เจ้าหน้าที่ Login' })).toBeVisible();
    expect(await context.cookies()).toEqual([]);

    // Playwright keeps every tab visible, so tell the page what a browser would
    await otherTab.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(otherTab).toHaveURL(/\/login/);
    await expect(otherTab.getByText('เซสชันสิ้นสุดแล้ว กรุณาเข้าสู่ระบบอีกครั้ง')).toBeVisible();
  });
});
