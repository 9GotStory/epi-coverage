import { expect, test } from './test';
import { syntheticUser } from './fixtures';
import { signInAs } from './helpers';

/** The row of tabs was wider than a phone, so the whole page scrolled sideways and the last tab was out of sight. */
for (const width of [320, 390]) {
  test(`/admin แสดงแท็บครบทุกแท็บบนจอกว้าง ${width}px โดยหน้าไม่เลื่อนไปด้านข้าง`, async ({
    page,
    context,
  }) => {
    await signInAs(
      context,
      syntheticUser({
        id: 'e2e-phone-admin',
        google_id: 'e2e-phone-admin',
        email: 'e2e-phone-admin@example.test',
        role: 'superadmin',
      }),
    );
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin');

    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(4);
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });

    for (const tab of await tabs.all()) {
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, await tab.innerText()).toBeLessThanOrEqual(0);
    }
  });
}
