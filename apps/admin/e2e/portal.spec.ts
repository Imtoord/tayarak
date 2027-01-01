import { expect } from '@playwright/test';
import { closeMenu, chooseRegion, expectAccessible, fixture, openMenu, openScreen, signIn, signOut, test, watchConsole, pick, preferences } from './support';

// Each journey signs in once and walks its screens through the sidebar (see support.ts for why).
// The journeys are independent; playwright.config.ts runs them one at a time.

test('landing page is Arabic, right-to-left, accessible, and switches to English and back', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page);
  await page.goto(world.baseUrl + '/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'كل رحلة، قدام عينيك.' })).toBeVisible();
  await expect(page.getByText('عرض تجريبي • بيانات مصطنعة بالكامل')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'أقسام البوابة' }).getByRole('link')).toHaveCount(5);
  await expectAccessible(page, testInfo, 'landing');

  await test.step('switch to English and back to Arabic', async () => {
    await page.getByRole('button', { name: /English/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { level: 1, name: 'Every trip, in front of your eyes.' })).toBeVisible();
    await expect(page).toHaveTitle(/\S/); // the page is read again in the new language, its title last
    await expectAccessible(page, testInfo, 'landing-en');
    await page.getByRole('button', { name: /العربية/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1, name: 'كل رحلة، قدام عينيك.' })).toBeVisible();
  });
  console.assertClean();
});

test('sign-in refuses a wrong password and stays on the form', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page);
  await page.goto(world.baseUrl + '/overview');
  // Design v5: the sign-in card's heading is the page's main heading; the way a shop joins sits beside it.
  await expect(page.getByRole('heading', { level: 1, name: 'تسجيل الدخول' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'عندك محل؟' })).toBeVisible();
  await expectAccessible(page, testInfo, 'sign-in');
  await signIn(page, world.superAdmin.phone, 'this-is-not-the-right-password');
  await expect(page.locator('form.login-card').getByRole('alert')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'أقسام البوابة' })).toHaveCount(0);
  console.assertClean();
});

test('a form that opens without signing in waits for the page, and the browser itself never sends it', async ({ browser, page }) => {
  const world = fixture(), console = watchConsole(page), early = await browser.newContext({ javaScriptEnabled: false, viewport: page.viewportSize() }), before = await early.newPage();
  const height = (target: typeof page) => target.locator('form').evaluate(async element => { await document.fonts.ready; return element.getBoundingClientRect().height; });
  // Two of them as a person sees them who turned animations off on the device.
  for (const [path, send, motion] of [['/merchant?id=synthetic', 'تسجيل الدخول', 'no-preference'], ['/delete-account', 'امسح الحساب', 'reduce'], ['/join', 'ابعت', 'reduce']] as const) await test.step(path, async () => {
    // As it looks on a weak line, before the page's scripts have arrived.
    await before.emulateMedia({ reducedMotion: motion }); await before.goto(world.baseUrl + path);
    const form = before.locator('form'), phone = form.getByLabel('رقم الموبايل'), again = form.locator('.late-page a');
    await expect(form.getByRole('button', { name: 'ثواني…' })).toBeDisabled();
    // A choice made now would be lost when the scripts arrive, so the shop-or-Rider pair waits too.
    if (path === '/join') await expect(form.getByRole('radio', { name: 'مندوب توصيل' })).toBeDisabled();
    // After ten seconds a link offers to open the page again. The test moves the link's own clock, so a slow machine changes nothing.
    const at = (ms: number) => again.evaluate((link, ms) => { link.closest('.late-page')!.getAnimations()[0].currentTime = ms; return getComputedStyle(link).visibility; }, ms);
    expect(await at(0)).toBe('hidden'); const waiting = await height(before);
    expect(await at(9_900)).toBe('hidden'); expect(await at(10_000)).toBe('visible');
    // It needs no script and opens the whole address again, with what stands after its question mark.
    await phone.fill('01000000000'); await again.click(); await expect(phone).toHaveValue(''); expect(before.url()).toBe(world.baseUrl + path);
    // Neither Enter nor the browser's own sending, as a password manager may do, leaves the page or loses what was typed.
    await phone.fill('01000000000'); await phone.press('Enter');
    await form.evaluate(element => HTMLFormElement.prototype.submit.call(element));
    await before.waitForTimeout(500);
    expect(before.url()).toBe(world.baseUrl + path);
    expect(await phone.inputValue()).toBe('01000000000'); // read once: expect() would wait for the page change the browser refused
    // With its scripts, the same page opens the form by itself, and nothing on it moves.
    await page.goto(world.baseUrl + path);
    await expect(page.getByRole('button', { name: send, exact: true })).toBeEnabled();
    await expect(page.locator('.late-page')).toHaveCount(0); expect(await height(page)).toBe(waiting);
  });
  await early.close(); console.assertClean();
});

test('super admin: overview, English and back, regions, orders, support chats, finance, sign-out', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile', order = world.orders[mobile ? 'mobile' : 'desktop'];
  await page.goto(world.baseUrl + '/overview');
  await signIn(page, world.superAdmin.phone, world.password);

  await test.step('overview', async () => {
    await expect(page.locator('.topbar h1')).toHaveText('نظرة عامة');
    await chooseRegion(page, world.region.id);
    await expect(page.getByRole('heading', { level: 2, name: 'المنطقة دلوقتي' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'محتاج تدخل منك' })).toBeVisible();
    await expect(page.locator('.kpis')).toContainText('طلبات جديدة النهارده');
    // Design v5: the account also sits at the foot of the «كل الأقسام» sheet; the sidebar's is the first.
    await expect(page.locator('.sidebar-user').first()).toContainText(world.superAdmin.name);
    // The seed's second region takes real orders, so the bar must say so (money-mode.test.mjs covers the other texts).
    await expect(page.locator('.topbar')).toContainText(/طلبات حقيقية بالكاش شغالة في \d+ منطقة/);
    await expect(page.locator('.skeletons')).toHaveCount(0);
    await expectAccessible(page, testInfo, 'overview');
  });

  await test.step('English inside the portal, kept across screens, then Arabic again', async () => {
    await (await preferences(page)).getByRole('button', { name: /English/ }).click();
    await closeMenu(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('.topbar h1')).toHaveText('Overview');
    await expect(page.getByRole('heading', { level: 2, name: 'The region now' })).toBeVisible();
    await openMenu(page);
    const nav = page.getByRole('navigation', { name: 'Portal sections' });
    await nav.getByRole('link', { name: 'Regions and services', exact: true }).click();
    await expect(page.locator('.topbar h1')).toHaveText('Regions');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 2, name: 'Service regions' })).toBeVisible();
    await expectAccessible(page, testInfo, 'regions-en');
    await (await preferences(page)).getByRole('button', { name: /العربية/ }).click();
    await closeMenu(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('.topbar h1')).toHaveText('المناطق');
  });

  if (!mobile) await test.step('the search box of the top bar: its text reaches the search page and stays out of the address', async () => {
    await page.getByRole('searchbox', { name: 'بحث برقم طلب، محل، مندوب أو موبايل' }).fill(order.code);
    await page.keyboard.press('Enter');
    await expect(page.locator('.topbar h1')).toHaveText('بحث');
    await expect(page.getByRole('searchbox', { name: 'رقم الطلب (6 حروف) أو الموبايل أو الاسم' })).toHaveValue(order.code);
    await expect(page.locator('#content').getByRole('link', { name: new RegExp(order.code) })).toBeVisible();
    expect(page.url()).toBe(world.baseUrl + '/search');
  });

  await test.step('regions: list and add a region', async () => {
    await openScreen(page, 'المناطق والخدمات', 'المناطق');
    await expect(page.getByRole('heading', { level: 2, name: 'مناطق الخدمة' })).toBeVisible();
    // The region chosen on the overview is still chosen: its boundary and, beside it, its services are on the page.
    await expect(page.getByRole('combobox', { name: 'المنطقة' })).toContainText(world.region.name);
    await expect(page.getByRole('heading', { level: 3, name: world.region.name, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: `الخدمات في ${world.region.name}` })).toBeVisible();
    const name = `منطقة من المتصفح ${world.run}-${mobile ? 'm' : 'd'}`;
    await page.getByRole('button', { name: 'منطقة جديدة' }).click();
    const form = page.locator('form.edit-form');
    await form.getByLabel('اسم المنطقة').fill(name);
    await form.getByLabel('اسم مختصر بالإنجليزي').fill(`${world.run}-browser-${mobile ? 'm' : 'd'}`);
    await form.getByLabel('سبب التغيير').fill('اختبار آلي ببيانات مصطنعة');
    await form.getByRole('button', { name: 'إضافة المنطقة' }).click();
    await expect(page.locator('.portal-success', { hasText: 'المنطقة اتضافت.' })).toBeVisible();
    // The new region opens at once.
    await expect(page.getByRole('heading', { level: 3, name, exact: true })).toBeVisible();
    await expectAccessible(page, testInfo, 'regions');
  });

  await test.step('orders list and one order in detail', async () => {
    await openScreen(page, 'الطلبات', 'الطلبات');
    // Design v5: the orders are a table, and an order opens in the panel beside it.
    const row = page.locator('table.data-table tbody tr').filter({ hasText: `طلب ${order.code}` });
    await expect(row).toBeVisible();
    await expect(row).toContainText('اتأكد');
    const details = row.getByRole('button', { name: `تفاصيل طلب ${order.code}` });
    await details.click();
    const shops = page.locator('aside.side-panel .panel-shops');
    await expect(shops).toContainText(world.branch);
    await expect(shops).toContainText(`${world.product} × 2`);
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expectAccessible(page, testInfo, 'orders');
  });

  await test.step('support chats', async () => {
    await openScreen(page, 'خدمة العملاء › المحادثات', 'خدمة العملاء');
    await expect(page.getByRole('heading', { level: 2, name: 'المحادثات' })).toBeVisible();
    await chooseRegion(page, world.region.id);
    await expect(page.locator('.skeletons')).toHaveCount(0);
    await expectAccessible(page, testInfo, 'support-chats');
  });

  await test.step('finance: commissions of live orders', async () => {
    await openScreen(page, 'المراجعة المحاسبية › عمولات الطلبات الحقيقية', 'عمولات الطلبات الحقيقية');
    await expect(page.getByRole('heading', { level: 2, name: 'عمولات الطلبات الحقيقية' })).toBeVisible();
    await chooseRegion(page, world.region.id);
    // A fresh synthetic region has no commission entries: one line says that nothing waits, and no empty list is shown.
    await expect(page.getByRole('heading', { name: 'مفيش فلوس مستنية تأكيد أو قرار' })).toBeVisible();
    for (const heading of ['دفعات عمولة مستنية تأكيد', 'طلبات إلغاء قيود']) await expect(page.getByRole('heading', { level: 2, name: heading })).toHaveCount(0);
    for (const heading of ['تقرير الفترة وملف المحاسب', 'كشف حساب مندوب'])
      await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    await expect(page.getByRole('button', { name: 'اعرض الكشف' })).toBeDisabled();
    await expect(page.locator('.skeletons')).toHaveCount(0);
    await expectAccessible(page, testInfo, 'finance-live');
  });

  await test.step('sign out', async () => { await signOut(page); });
  console.assertClean();
});

test('merchant: branch orders, dark theme, add and edit a product, sign-out', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile', order = world.orders[mobile ? 'mobile' : 'desktop'];
  await page.goto(world.baseUrl + '/merchant');
  await signIn(page, world.merchant.phone, world.password);

  await test.step('branch orders: see the new order', async () => {
    await expect(page.locator('.topbar h1')).toHaveText('طلبات النهارده');
    // A shop account sees only shop screens.
    await openMenu(page);
    const nav = page.getByRole('navigation', { name: 'أقسام البوابة' });
    await expect(nav.getByRole('link', { name: 'المنيو', exact: true })).toBeVisible();
    for (const staffOnly of ['المناطق والخدمات', 'نظرة عامة', 'المراجعة المحاسبية', 'خدمة العملاء']) await expect(nav.getByRole('link', { name: staffOnly, exact: true })).toHaveCount(0);
    if (mobile) {
      await expectAccessible(page, testInfo, 'merchant-menu');
      await closeMenu(page);
      await expect(nav).toBeHidden();
      await expect(page.getByRole('navigation', { name: 'وصول سريع' }).getByRole('link')).toHaveCount(4);
    }
    // The board: the new order waits in the first column. On top: one switch for the shop, and nothing else to set.
    await expect(page.getByRole('region', { name: 'جديد' })).toContainText(order.code);
    await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.figures')).toHaveCount(0);
    const card = page.locator('article.order-card').filter({ has: page.getByRole('heading', { level: 3, name: `طلب ${order.code}` }) });
    await expect(card).toContainText(world.product);
    await expect(card.getByRole('button', { name: 'اقبل الطلب' })).toBeVisible();
    await expectAccessible(page, testInfo, 'merchant-orders');
  });

  await test.step('the rest of the order is behind one button, and the shop’s settings have their own page', async () => {
    const card = page.locator('article.order-card').filter({ has: page.getByRole('heading', { level: 3, name: `طلب ${order.code}` }) });
    await expect(card.getByText('منتج ناقص أو محتاج بديل')).toBeHidden();
    await card.getByLabel(`خيارات طلب ${order.code}`).click();
    await expect(card.getByText('منتج ناقص أو محتاج بديل')).toBeVisible();
    await expectAccessible(page, testInfo, 'merchant-order-more');
    await openScreen(page, 'مواعيد الشغل', 'مواعيد الشغل');
    await expect(page.getByText('فتح وقفل الفروع ووقت التجهيز')).toBeVisible();
    await openScreen(page, 'إعدادات المحل', 'إعدادات المحل');
    await expect(page.getByRole('region', { name: 'الإشعارات' })).toBeVisible();
    await expectAccessible(page, testInfo, 'merchant-settings');
    await openScreen(page, 'الطلبات', 'طلبات النهارده');
  });

  await test.step('accepting is refused while real orders are off', async () => {
    const card = page.locator('article.order-card').filter({ has: page.getByRole('heading', { level: 3, name: `طلب ${order.code}` }) });
    // Real orders are not open in any region by default (live cash-on-delivery settings are off), so the API refuses
    // the status change and the portal says so plainly instead of pretending the order moved on.
    await card.getByRole('button', { name: 'اقبل الطلب' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'الخدمة دي غير مفعّلة حاليًا.' })).toBeVisible();
  });

  await test.step('dark theme, kept across screens', async () => {
    await pick(page, (await preferences(page)).getByRole('combobox', { name: 'المظهر' }), 'dark');
    await closeMenu(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectAccessible(page, testInfo, 'merchant-orders-dark');
  });

  await test.step('catalog: add a product', async () => {
    await openScreen(page, 'المنيو', 'المنيو');
    await expect(page.getByRole('row').filter({ hasText: world.product }).first()).toBeVisible();
    await page.getByRole('button', { name: 'منتج جديد' }).click();
    const form = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'منتج جديد' }) }).locator('form.edit-form');
    const name = `عدس تجريبي ${world.run}-${mobile ? 'm' : 'd'}`;
    await form.getByLabel('اسم المنتج').fill(name);
    await form.getByLabel('السعر بالجنيه').fill('35');
    // The size for delivery and the quantity wait under «تفاصيل أكتر» with their usual answers.
    await form.getByText('تفاصيل أكتر').click();
    await form.getByRole('button', { name: 'متوسط' }).click();
    await form.getByLabel('الكمية المتاحة').fill('7');
    await form.getByRole('button', { name: 'احفظ المنتج' }).click();
    await expect(form.locator('.quick-done', { hasText: `${name} ظهر للعملاء.` })).toBeVisible();
    const card = page.getByRole('row').filter({ hasText: name });
    await expect(card).toContainText('متاح'); await expect(card).not.toContainText('مستني مراجعة الإدارة');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectAccessible(page, testInfo, 'catalog-dark');
  });

  await test.step('catalog: change a price', async () => {
    await page.getByRole('button', { name: `تعديل ${world.product}` }).click();
    const card = page.locator('tr.row-detail form.edit-form');
    // Both viewports edit the same seeded product, so each sets its own price (an unchanged price is not a change).
    const [typed, shown] = mobile ? ['28.75', '28.75'] : ['27.5', '27.50'];
    await card.getByLabel('السعر بالجنيه').fill(typed);
    await card.getByLabel('سبب التغيير').fill('تعديل سعر في اختبار آلي');
    await card.getByRole('button', { name: 'حفظ التغيير' }).click();
    await expect(page.locator('.portal-success', { hasText: 'المنتج اتحفظ.' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: world.product }).first().locator('.cell-price')).toContainText(shown);
  });

  await test.step('sign out', async () => { await signOut(page); });
  console.assertClean();
});

test('a real order is cancelled by support, and an old stuck one is closed by its shop', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), viewport = testInfo.project.name === 'mobile' ? 'mobile' : 'desktop';
  const open = world.live.open[viewport], stuck = world.live.stuck[viewport];
  const shopCard = (code: string) => page.locator('article.order-card').filter({ has: page.getByRole('heading', { level: 3, name: `طلب ${code}` }) });

  await test.step('support finds the order and cancels it with a reason', async () => {
    await page.goto(world.baseUrl + '/support');
    await signIn(page, world.superAdmin.phone, world.password);
    await chooseRegion(page, world.live.regionId);
    await page.getByLabel('دوّر على طلب').fill(open.code);
    await page.getByRole('button', { name: 'بحث', exact: true }).click();
    await page.getByRole('button', { name: `فتح طلب ${open.code}` }).click();
    const order = page.getByRole('article', { name: `طلب ${open.code}` });
    await order.getByRole('button', { name: 'إلغاء الطلب' }).click();
    const form = order.locator('form.return-form');
    await form.getByRole('button', { name: 'إلغاء الطلب' }).click();
    await expect(form.getByRole('alert')).toBeVisible(); // a reason is required
    await form.getByLabel('سبب الإلغاء').fill('اختبار آلي: العميل كلّمنا');
    await expectAccessible(page, testInfo, 'support-cancel');
    await form.getByRole('button', { name: 'إلغاء الطلب' }).click();
    await expect(order.getByRole('status')).toHaveText('الطلب اتلغى، والبضاعة رجعت للمخزون.');
    await expect(order.getByRole('button', { name: 'إلغاء الطلب' })).toHaveCount(0);
    await testInfo.attach('support-cancelled', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    await signOut(page);
  });

  await test.step('the shop sees no way to prepare either, and closes the stuck one', async () => {
    await page.goto(world.baseUrl + '/merchant');
    await signIn(page, world.live.merchant.phone, world.password);
    const waiting = shopCard(stuck.code);
    await expect(waiting).toContainText('الطلب ده بيتلغى. وقّف التجهيز');
    for (const name of ['اقبل الطلب', 'مش هقدر أجهّزه']) await expect(waiting.getByRole('button', { name })).toHaveCount(0);
    await expect(waiting).not.toContainText('المندوب هيدفع للفرع');
    await expect(waiting.getByRole('button', { name: 'البضاعة رجعت الفرع' })).toBeEnabled();
    await expectAccessible(page, testInfo, 'merchant-cancelling');
    await testInfo.attach('merchant-cancelling', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    await waiting.getByRole('button', { name: 'البضاعة رجعت الفرع' }).click();
    await expect(waiting).toHaveCount(0); // it left the orders to prepare
    await expect(shopCard(open.code)).toHaveCount(0);
    await page.getByRole('group', { name: 'عرض الطلبات' }).getByRole('button', { name: 'الكل', exact: true }).click();
    for (const code of [stuck.code, open.code]) {
      await expect(shopCard(code)).toContainText('محدش دفع فيه حاجة');
      for (const name of ['اقبل الطلب', 'الطلب جاهز', 'مش هقدر أجهّزه', 'البضاعة رجعت الفرع']) await expect(shopCard(code).getByRole('button', { name })).toHaveCount(0);
    }
    await signOut(page);
  });
  console.assertClean();
});
