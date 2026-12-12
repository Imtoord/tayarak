import { expect, test } from '@playwright/test';
import { expectAccessible, fixture, openScreen, signIn, signOut, watchConsole } from './support';

// Each journey signs in once and walks its screens through the sidebar (see support.ts for why).
// The journeys are independent; playwright.config.ts runs them one at a time.

test('landing page is Arabic, right-to-left and accessible', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page);
  await page.goto(world.baseUrl + '/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'كل رحلة، قدام عينيك.' })).toBeVisible();
  await expect(page.getByText('عرض تجريبي • بيانات مصطنعة بالكامل')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'أقسام البوابة' }).getByRole('link')).toHaveCount(5);
  await expectAccessible(page, testInfo, 'landing');
  console.assertClean();
});

test('sign-in refuses a wrong password and stays on the form', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page);
  await page.goto(world.baseUrl + '/overview');
  await expect(page.getByRole('heading', { level: 1, name: 'كل طلب، من كل محل، في رحلة واحدة.' })).toBeVisible();
  await expectAccessible(page, testInfo, 'sign-in');
  await signIn(page, world.superAdmin.phone, 'this-is-not-the-right-password');
  await expect(page.locator('form.login-card').getByRole('alert')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'أقسام البوابة' })).toHaveCount(0);
  console.assertClean();
});

test('super admin: overview, regions, orders, support chats, finance, sign-out', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile';
  await page.goto(world.baseUrl + '/overview');
  await signIn(page, world.superAdmin.phone, world.password);

  await test.step('overview', async () => {
    await expect(page.locator('.topbar h1')).toHaveText('نظرة عامة');
    await expect(page.locator('.sidebar-user')).toContainText(world.superAdmin.name);
    await expect(page.getByText('تجريبي • مفيش فلوس حقيقية')).toBeVisible();
    await expect(page.locator('.skeletons')).toHaveCount(0);
    await expectAccessible(page, testInfo, 'overview');
  });

  await test.step('regions: list and add a region', async () => {
    await openScreen(page, 'المناطق', 'المناطق');
    await expect(page.getByRole('heading', { level: 2, name: 'مناطق الخدمة' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: world.region.name })).toBeVisible();
    const name = `منطقة من المتصفح ${world.run}-${mobile ? 'm' : 'd'}`;
    await page.getByRole('button', { name: 'منطقة جديدة' }).click();
    const form = page.locator('form.edit-form');
    await form.getByLabel('اسم المنطقة').fill(name);
    await form.getByLabel('اسم مختصر بالإنجليزي').fill(`${world.run}-browser-${mobile ? 'm' : 'd'}`);
    await form.getByLabel('سبب التغيير').fill('اختبار آلي ببيانات مصطنعة');
    await form.getByRole('button', { name: 'إضافة المنطقة' }).click();
    await expect(page.getByText('المنطقة اتضافت.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name })).toBeVisible();
    await expectAccessible(page, testInfo, 'regions');
  });

  await test.step('orders list and one order in detail', async () => {
    await openScreen(page, 'الطلبات', 'الطلبات');
    await expect(page.getByRole('heading', { level: 2, name: 'كل طلبات مناطقك' })).toBeVisible();
    const card = page.locator('article.case-card').filter({ has: page.getByRole('heading', { name: `طلب ${world.order.code}` }) });
    await expect(card).toBeVisible();
    await expect(card).toContainText('اتأكد');
    await card.getByRole('button', { name: 'عرض المحلات والمنتجات' }).click();
    await expect(card.locator('.branch-list')).toContainText(world.branch);
    await expect(card.locator('.branch-list')).toContainText(`${world.product} × 2`);
    await expect(card.getByRole('button', { name: 'إخفاء المحلات' })).toHaveAttribute('aria-expanded', 'true');
    await expectAccessible(page, testInfo, 'orders');
  });

  await test.step('support chats', async () => {
    await openScreen(page, 'المحادثات', 'المحادثات');
    await expect(page.locator('.skeletons')).toHaveCount(0);
    await expectAccessible(page, testInfo, 'support-chats');
  });

  await test.step('finance: commissions of live orders', async () => {
    await openScreen(page, 'عمولات الطلبات الحقيقية', 'عمولات الطلبات الحقيقية');
    await expect(page.locator('.skeletons')).toHaveCount(0);
    await expectAccessible(page, testInfo, 'finance-live');
  });

  await test.step('sign out', async () => { await signOut(page); });
  console.assertClean();
});

test('merchant: branch orders, add and edit a product, sign-out', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile';
  await page.goto(world.baseUrl + '/merchant');
  await signIn(page, world.merchant.phone, world.password);

  await test.step('branch orders show the seeded order', async () => {
    await expect(page.locator('.topbar h1')).toHaveText('بوابة المحلات');
    await expect(page.getByRole('heading', { level: 2, name: 'طلبات فروعك' })).toBeVisible();
    await expect(page.getByText(world.order.code).first()).toBeVisible();
    await expect(page.getByText(world.product).first()).toBeVisible();
    await expectAccessible(page, testInfo, 'merchant-orders');
  });

  await test.step('catalog: add a product', async () => {
    await openScreen(page, 'المنتجات', 'المنتجات');
    await expect(page.getByRole('heading', { level: 3, name: world.product })).toBeVisible();
    await page.getByRole('button', { name: 'إضافة منتج' }).click();
    const form = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'منتج جديد' }) }).locator('form.edit-form');
    const name = `عدس تجريبي ${world.run}-${mobile ? 'm' : 'd'}`;
    await form.getByLabel('اسم المنتج').fill(name);
    await form.getByLabel('السعر بالجنيه').fill('35');
    await form.getByLabel('الكمية المتاحة').fill('7');
    await form.getByLabel('الوزن بالكيلو').fill('1');
    await form.getByLabel('الحجم باللتر').fill('1.2');
    await form.getByLabel('سبب التغيير').fill('اختبار آلي ببيانات مصطنعة');
    await form.getByRole('button', { name: 'حفظ المنتج' }).click();
    await expect(page.getByText('اتحفظ. المنتج هيظهر للعملاء بعد مراجعة الإدارة.')).toBeVisible();
    const card = page.locator('article.case-card').filter({ has: page.getByRole('heading', { level: 3, name }) });
    await expect(card).toContainText('مستني مراجعة الإدارة');
    await expectAccessible(page, testInfo, 'catalog');
  });

  await test.step('catalog: change a price', async () => {
    const card = page.locator('article.case-card').filter({ has: page.getByRole('heading', { level: 3, name: world.product }) });
    await card.getByRole('button', { name: `تعديل ${world.product}` }).click();
    await card.getByLabel('السعر بالجنيه').fill('27.5');
    await card.getByLabel('سبب التغيير').fill('تعديل سعر في اختبار آلي');
    await card.getByRole('button', { name: 'حفظ التغيير' }).click();
    await expect(page.getByText('المنتج اتحفظ.')).toBeVisible();
    await expect(card.locator('.case-total').first()).toContainText('27.50');
  });

  await test.step('sign out', async () => { await signOut(page); });
  console.assertClean();
});
