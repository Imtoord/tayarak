import { expect, type Page, type TestInfo } from '@playwright/test';
import { chooseRegion, expectAccessible, fixture, openScreen, signIn, signOut, test, tooWide, watchConsole } from './support';

// «العمولة» (docs/production/SHOP_COMMISSION.md) through three people: the accountant records what a shop paid, the
// administrator confirms it and changes the percentages, and the shop reads its own account.
const money = (text: string) => text.replace(/[\u2066-\u2069\u200e\u200f\s]/g, '');
const looked = async (page: Page, testInfo: TestInfo, name: string) => {
  expect(await tooWide(page), name).toEqual([]); await expectAccessible(page, testInfo, name);
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
};
const kpi = (page: Page, label: string) => page.locator('.kpi').filter({ hasText: label }).locator('strong').innerText().then(money);

test('a shop\'s payment is recorded and corrected by one person, and the percentages are changed on one page', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile', mine = world.commission[mobile ? 'mobile' : 'desktop'], receipt = `e2e-${testInfo.project.name}`, again = `${receipt}-again`;
  const row = page.getByRole('row').filter({ hasText: mine.vendor }), opened = page.locator('.row-detail'), open = () => page.getByRole('button', { name: `عمولة ${mine.vendor} الفرع الرئيسي` }).click();

  await test.step('the accountant sees what the shop owes and records its payment', async () => {
    await page.goto(world.baseUrl + '/commission');
    await signIn(page, world.commission.accountant.phone, world.password);
    await expect(row).toContainText('10%'); expect(money(await row.innerText())).toContain('50');
    await looked(page, testInfo, 'commission-shops');
    await open();
    await expect(opened.getByRole('button', { name: 'تغيير النسبة' })).toHaveCount(0);
    await expect(opened.getByRole('row').filter({ hasText: 'عمولة طلب' })).toContainText('10%');
    await looked(page, testInfo, 'commission-shop');
    await opened.getByRole('button', { name: 'المحل دفع' }).click();
    await opened.getByLabel('المبلغ بالجنيه').fill('60'); await opened.getByLabel('رقم الإيصال أو التحويل').fill(receipt);
    await opened.getByRole('button', { name: 'سجّل الدفعة' }).click();
    await expect(opened.getByRole('alert')).toContainText('المبلغ أكتر من اللي على المحل');
    await opened.getByLabel('المبلغ بالجنيه').fill('30');
    await opened.getByRole('button', { name: 'سجّل الدفعة' }).click();
    await expect(page.locator('.portal-success')).toContainText('الدفعة اتسجلت');
    await expect(opened.getByRole('row').filter({ hasText: receipt })).toContainText('اتأكد');
    await expect.poll(async () => money(await opened.locator('.finance-balances .grand').first().innerText())).toContain('20');
    await expect(page.getByRole('button', { name: /^مستني تأكيد/ }), 'nothing waits for a second person').toHaveCount(0);
    await signOut(page);
  });

  await test.step('the administrator cancels it and records it again alone, and changes the shop\'s and the motorcycle\'s percentage', async () => {
    await signIn(page, world.superAdmin.phone, world.password); await expect(page.locator('.sidebar-user').first()).toContainText(world.superAdmin.name);
    await openScreen(page, 'العمولة', 'العمولة'); await expect(page.locator('dialog.more-sheet[open]')).toHaveCount(0); await chooseRegion(page, world.commission.regionId);
    await open();
    const paid = opened.getByRole('row').filter({ hasText: receipt });
    await paid.getByRole('button', { name: 'إلغاء القيد' }).click(); await opened.getByRole('textbox', { name: 'ليه القيد ده غلط؟' }).fill('إيصال غلط'); await opened.getByRole('button', { name: 'ألغي القيد' }).click();
    await expect(page.locator('.portal-success')).toContainText('القيد اتلغى'); await expect.poll(async () => money(await opened.locator('.finance-balances .grand').first().innerText())).toContain('50');
    await looked(page, testInfo, 'commission-cancelled');
    await opened.getByRole('button', { name: 'المحل دفع' }).click(); await opened.getByLabel('المبلغ بالجنيه').fill('30'); await opened.getByLabel('رقم الإيصال أو التحويل').fill(again);
    await opened.getByRole('button', { name: 'سجّل الدفعة' }).click(); await expect(paid.filter({ hasText: again })).toContainText('اتأكد');
    await opened.getByRole('button', { name: 'تغيير النسبة' }).click();
    await opened.getByLabel('النسبة %').fill('12.5'); await opened.getByLabel('سبب التغيير').fill('اتفاق مصطنع');
    await opened.getByRole('button', { name: 'حفظ النسبة' }).click();
    await expect(page.locator('.portal-success')).toContainText('نسبة المحل اتغيّرت'); await expect(row).toContainText('12.5%');
    await opened.getByText(/تغييرات النسبة/).click(); await expect(opened.locator('details')).toContainText('اتفاق مصطنع');
    await looked(page, testInfo, 'commission-changed');
    await page.getByRole('button', { name: 'التوصيل', exact: true }).click();
    const motorcycle = page.locator('article.case-card').filter({ has: page.getByRole('heading', { name: 'موتوسيكل' }) }), next = mobile ? '22' : '21';
    await motorcycle.getByRole('button', { name: 'تغيير النسبة' }).click();
    await motorcycle.getByLabel('النسبة %').fill(next); await motorcycle.getByLabel('سبب التغيير').fill('تجربة');
    await looked(page, testInfo, 'commission-delivery');
    await motorcycle.getByRole('button', { name: 'حفظ النسبة' }).click();
    await expect(motorcycle).toContainText(`${next}%`);
    await page.getByRole('button', { name: 'المشاوير', exact: true }).click(); await expect(page.getByRole('link', { name: 'حط السعر الأول' })).toHaveCount(4);
    expect(await kpi(page, 'من المحلات')).toMatch(/^100/);
    await signOut(page);
  });

  await test.step('the shop reads its percentage, what is left and the payment, and nothing of the staff', async () => {
    await signIn(page, mine.merchant.phone, world.password); await expect(page.locator('.sidebar-user').first()).toContainText(mine.merchant.name);
    // This address is not for a shop: the portal opens the shop's own first screen.
    await expect.poll(() => new URL(page.url()).pathname).toBe('/merchant');
    await openScreen(page, 'كشف البضاعة', 'كشف البضاعة');
    const own = page.locator('section.report').filter({ has: page.getByRole('heading', { name: 'عمولة طيارك' }) });
    await expect(own.locator('.finance-balances').first()).toContainText('12.5%'); await expect(own.locator('.finance-balances').first()).toContainText('عليك لطيارك');
    await expect(own.getByRole('row').filter({ hasText: again })).toContainText('اتأكد');
    await expect(own).not.toContainText('اتفاق مصطنع'); await expect(own.getByRole('button', { name: 'إلغاء القيد' })).toHaveCount(0);
    await looked(page, testInfo, 'commission-own');
    await own.getByRole('button', { name: 'بالشهر' }).click(); await expect(own.getByRole('row').filter({ hasText: 'عمولة طلب' })).toBeVisible();
    await own.getByRole('button', { name: 'اللي قبله' }).click(); await expect(own).toContainText('مفيش حركة في الفترة دي');
    await expect(own.getByRole('button', { name: 'بالشهر' })).toHaveAttribute('aria-pressed', 'true');
  });
  console.assertClean();
});
