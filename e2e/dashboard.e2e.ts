import type { Page } from '@playwright/test';
import { thaiCalendarDay, thaiFiscalYear } from '../src/shared/vaccine/calendarDay';
import { expect, test } from './test';
import { signInAs } from './helpers';
import { summaryFixture, syntheticUser } from './fixtures';
import { seedCoverageGoal, seedDashboardSummary, seedOpenData } from './localWorker';

/**
 * The public Summary Dashboard and the year comparison, with Dashboard Summaries and Coverage Goals from the
 * real Worker and D1, and HDC OpenData beside them (Issues #80, #200, #242, #251, #253). All data is synthetic.
 */

/** The page opens on the current Fiscal Year. */
const FISCAL_YEAR = thaiFiscalYear(thaiCalendarDay(new Date()));

test.beforeAll(() => {
  seedCoverageGoal({ quarter: 4, percent: 90 });
  seedDashboardSummary('1yr', FISCAL_YEAR, summaryFixture());
  seedDashboardSummary('1yr', FISCAL_YEAR, summaryFixture({ total: 1, view2Coverage: 12.5 }), '1');
  seedDashboardSummary('1yr', FISCAL_YEAR - 1, summaryFixture({ view2Coverage: 44.44 }));
  seedOpenData('s_epi_complete', FISCAL_YEAR, {
    id: '28dd2c7955ce926456240b2ff0100bde', // the 1-year report
    b_year: String(FISCAL_YEAR),
    hospcode: '06422',
    areacode: '54060101',
    date_com: '202612010301',
    target: 8,
    result: 5,
  });
  // Issue #80: an older summary without the fields that the cards need
  seedDashboardSummary('2yr', FISCAL_YEAR, { total: 9, view2Coverage: 77.77, view2Passed: 7 });
});

const SIGN_IN_FOR_FACILITIES = 'เข้าสู่ระบบเพื่อดูผลรายหน่วยบริการ';

/** Opens the page, and returns the 1-year card and what the Worker answered. */
async function openDashboard(page: Page) {
  const answer = page.waitForResponse((response) =>
    response.url().includes('/api/dashboard-summaries?'),
  );
  await page.goto('/dashboard');
  const card = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'ภาพรวมเด็กอายุครบ 1 ปี' }),
  });
  await expect(card.getByText('66.67%').first()).toBeVisible();
  return { card, answer: await (await answer).text() };
}

test('a visitor sees district totals, vaccines and Coverage Goals, and no Facility', async ({
  page,
}) => {
  const { card, answer } = await openDashboard(page);

  await expect(card.getByText('83.33%').first()).toBeVisible();
  await expect(card.getByText('เป้าหมาย: 90% ขึ้นไป').first()).toBeVisible();
  expect(await page.getByText('NaN').count()).toBe(0);
  // An unusable summary and a missing one both say so, and neither is a zero
  await expect(page.getByText(`ยังไม่มีข้อมูลสรุปปีงบประมาณ ${FISCAL_YEAR}`)).toHaveCount(3);

  await card.getByRole('button', { name: 'ดูรายละเอียดการประเมิน' }).click();
  await expect(card.getByRole('link', { name: SIGN_IN_FOR_FACILITIES })).toBeVisible();
  await card.getByRole('tab', { name: 'มุมมองที่ 1 (รายวัคซีน)' }).click();
  await expect(card.getByText('HBV เข็ม 1').first()).toBeVisible();
  expect(answer).toContain('HBV เข็ม 1');
  expect(answer).not.toMatch(/facilityBreakdown|06422/);

  await page.getByRole('combobox', { name: 'ไตรมาส' }).click();
  await page.getByRole('option', { name: /ไตรมาส 1/ }).click();
  await expect(card.getByText('12.50%').first()).toBeVisible();
  await page.getByRole('combobox', { name: 'ปีงบประมาณ' }).click();
  await page.getByRole('option', { name: String(FISCAL_YEAR - 1) }).click();
  await expect(card.getByText('44.44%').first()).toBeVisible();
});

test('a visitor sees HDC Coverage, which comes from this system and never from MOPH', async ({
  page,
}) => {
  // The network guard of every test refuses a request to MOPH
  const { card } = await openDashboard(page);
  await card.getByRole('button', { name: 'ดูรายละเอียดการประเมิน' }).click();
  const answer = page.waitForResponse((response) => response.url().includes('/api/opendata/'));

  await card.getByRole('button', { name: 'ความครอบคลุมตาม HDC (Fully Immunized)' }).click();

  expect((await answer).status()).toBe(200);
  await expect(card.getByText('62.5%')).toBeVisible();
  await expect(card.getByText('5/8 คน')).toBeVisible();
});

test('a signed-in user sees every Facility, and both years in the comparison', async ({
  page,
  context,
}) => {
  const account = { id: 'e2e-dashboard', google_id: 'e2e-dashboard', hoscode: '00002' };
  await signInAs(context, syntheticUser(account));
  const { card } = await openDashboard(page);

  await card.getByRole('button', { name: 'ดูรายละเอียดการประเมิน' }).click();
  await expect(card.getByText('(2/3)').first()).toBeVisible();
  await expect(card.getByRole('link', { name: SIGN_IN_FOR_FACILITIES })).toHaveCount(0);

  await page.goto('/dashboard/comparison');
  const chosen = (year: number) =>
    page.getByRole('button', { name: new RegExp(`${year}`) }).first();
  await expect(chosen(FISCAL_YEAR)).toHaveAttribute('aria-pressed', 'true');
  await expect(chosen(FISCAL_YEAR - 1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('44.44%').first()).toBeVisible();
  await expect(page.getByText('66.67%').first()).toBeVisible();
});
