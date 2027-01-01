import { expect, type Page } from '@playwright/test';
import { chooseRegion, closeMenu, expectAccessible, fixture, openScreen, pick, picture, preferences, signIn, test, tooWide, watchConsole } from './support';

// The two things a shop does by itself (owner, 23 December 2026): it takes its place from the map or with one press, with
// no number to type, and it adds products from pictures. The browser's place is a made-up point near the seed's shops.
const inRegion = { latitude: 28.123456, longitude: 30.754321, accuracy: 12 }, outside = { latitude: 29.5, longitude: 31.2, accuracy: 12 };
const placed = (page: Page) => page.locator('input[type=hidden][name=place]').inputValue();
const point = (value: string) => value.split(',').map(Number);

test('staff add a shop: the place comes from a tap on the map or a paste, and only inside the region', async ({ page, context }, testInfo) => {
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile', name = `محل من المتصفح ${world.run}-${mobile ? 'm' : 'd'}`;
  await page.goto(world.baseUrl + '/vendors');
  await signIn(page, world.superAdmin.phone, world.password);
  await chooseRegion(page, world.shops.region.id);
  await page.getByRole('button', { name: 'إضافة محل' }).click();
  const form = page.locator('form.edit-form'), picker = form.locator('.place-picker'), save = form.getByRole('button', { name: 'حفظ المحل' });
  await expect(form).not.toContainText(/خط العرض|خط الطول/);
  await expect(form.getByLabel('سبب التغيير')).toHaveCount(0);
  await form.getByLabel('اسم المحل').fill(name);
  await pick(page, form.getByRole('combobox', { name: 'النوع' }), 'GROCERY');
  await form.getByLabel('اسم الفرع').fill('الفرع الرئيسي');
  await form.getByLabel('العنوان بالكلام').fill('عنوان مصطنع للاختبار');

  const paste = async (text: string) => { await picker.getByLabel('المكان من خرايط جوجل').fill(text); await page.keyboard.press('Enter'); }; // places the pin; the form is not sent
  await test.step('no place, or a place outside the region, is not saved', async () => {
    await expect(picker.locator('.place-map canvas')).toBeVisible();
    await expect(picker.getByRole('button', { name: 'خد مكاني الحالي' })).toHaveCount(0);
    await save.click();
    await expect(form.getByRole('alert')).toContainText('دوس على مكانه في الخريطة');
    await picker.getByText('معايا المكان من خرايط جوجل').click();
    await paste(`${outside.latitude}, ${outside.longitude}`);
    await expect(picker.getByRole('status')).toContainText('بره حدود المنطقة');
    await save.click();
    await expect(form.getByRole('alert')).toContainText('بره حدود المنطقة');
  });

  await test.step('a tap on the map moves the pin there, the keyboard moves it on, and a link from Google Maps too', async () => {
    await paste(`${inRegion.latitude}, ${inRegion.longitude}`);
    await expect.poll(() => placed(page)).toBe('28.123456,30.754321');
    await expect(picker.getByRole('status')).toContainText('المكان اتحدد.');
    await picker.locator('.place-map canvas').click({ position: { x: 60, y: 90 } });
    await expect.poll(async () => point(await placed(page))[0]).toBeGreaterThan(28.123456);
    await expect.poll(async () => point(await placed(page))[1]).toBeLessThan(30.754321);
    await paste(`${inRegion.latitude}, ${inRegion.longitude}`);
    await expect.poll(() => placed(page)).toBe('28.123456,30.754321');
    const pin = picker.getByRole('button', { name: /مكان المحل\. حرّك العلامة بالأسهم/ });
    await pin.focus(); await page.keyboard.press('ArrowUp');
    await expect.poll(async () => point(await placed(page))[0]).toBeGreaterThan(28.123456);
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => point(await placed(page))[1]).toBeGreaterThan(30.7546);
    await expectAccessible(page, testInfo, 'new-shop');
    await paste('https://www.google.com/maps/place/Shop/@28.11,30.74,17z/data=!3d28.111222!4d30.744333');
    await expect.poll(() => placed(page)).toBe('28.111222,30.744333');
  });

  await save.click();
  await expect(page.locator('.portal-success', { hasText: 'المحل اتضاف.' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible();
  console.assertClean();
});

test('a new shop: its place, the first product from a picture, then several at once', async ({ page, context }, testInfo) => {
  test.setTimeout(150_000);
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile', shop = world.shops[mobile ? 'mobile' : 'desktop'];
  await page.goto(world.baseUrl + '/merchant/settings');
  await signIn(page, shop.phone, world.password);

  await test.step('the place: refused permission is explained, then one press and save', async () => {
    await page.getByRole('button', { name: /مكان المحل على الخريطة/ }).click();
    const form = page.locator('form.shop-place');
    await form.getByRole('button', { name: 'خد مكاني الحالي' }).click();
    await expect(form.getByRole('alert')).toContainText('المتصفح ممنوع ياخد المكان.');
    await context.grantPermissions(['geolocation']); await context.setGeolocation({ ...inRegion, accuracy: 340 });
    await form.getByRole('button', { name: 'خد مكاني الحالي' }).click();
    // A rough reading wants eyes on the map before it is taken.
    await expect(form.getByRole('status')).toContainText('المكان ممكن يفرق لحد 340 متر.');
    await form.getByRole('button', { name: 'احفظ المكان' }).click();
    await expect(form.getByRole('alert')).toBeVisible();
    await form.getByRole('button', { name: 'العلامة صح' }).click();
    await expectAccessible(page, testInfo, 'shop-place');
    await form.getByRole('button', { name: 'احفظ المكان' }).click();
    await expect(page.locator('.portal-success', { hasText: 'مكان المحل اتحفظ.' })).toBeVisible();
  });

  const box = page.locator('section.quick-product'), table = page.getByRole('row');
  await test.step('the first product: picture, name, price, section', async () => {
    await openScreen(page, 'المنيو', 'المنيو');
    await page.getByRole('button', { name: 'ضيف أول منتج' }).click();
    const camera = box.getByText('صوّر بالكاميرا');
    if (mobile) await expect(camera).toBeVisible(); else await expect(camera).toBeHidden();
    await box.getByLabel('صورة المنتج', { exact: true }).setInputFiles(picture('koshary', [200, 150, 60], 3200, 2400));
    await expect(box.getByAltText('الصورة اللي اخترتها')).toBeVisible();
    await box.getByLabel('اسم المنتج').fill('كشري وسط');
    await box.getByLabel('السعر بالجنيه').fill('٣٥');
    await box.getByRole('button', { name: 'وجبات' }).click();
    await expectAccessible(page, testInfo, 'quick-product');
    await box.getByLabel('السعر بالجنيه').press('Enter');
    await expect(box.getByRole('status')).toContainText('اتحفظ — ضيف منتج تاني');
    await expect(table.filter({ hasText: 'كشري وسط' })).toContainText('35.00');
    // The next one keeps the section and starts from the picture.
    await expect(box.getByRole('button', { name: 'وجبات' })).toHaveAttribute('aria-pressed', 'true');
    await expect(box.getByLabel('اسم المنتج')).toHaveValue('');
    await expect(box.getByLabel('صورة المنتج', { exact: true })).toBeFocused();
  });

  await test.step('several pictures: a row that is not complete is pointed out, then all are saved', async () => {
    await box.getByRole('button', { name: 'ضيف كذا منتج مرة واحدة' }).click();
    await box.getByLabel('صور المنتجات', { exact: true }).setInputFiles([picture('one', [180, 60, 40]), picture('two', [60, 140, 80]), picture('three', [60, 80, 160])]);
    await expect(box.locator('.quick-rows > li')).toHaveCount(3);
    for (const [index, name, price] of [[1, 'كشري صغير', '25'], [2, 'كشري كبير', '45'], [3, 'طاجن مكرونة', '']] as const) { await box.getByLabel(`اسم المنتج رقم ${index}`).fill(name); await box.getByLabel(`سعر المنتج رقم ${index} بالجنيه`).fill(price); }
    await box.getByRole('button', { name: 'احفظ المنتجات (3)' }).click();
    await expect(box.locator('.quick-rows > li').nth(2).getByRole('alert')).toBeVisible();
    await expect(table.filter({ hasText: 'كشري صغير' })).toHaveCount(0);
    await box.getByLabel('سعر المنتج رقم 3 بالجنيه').fill('60');
    await expectAccessible(page, testInfo, 'quick-many');
    await box.getByRole('button', { name: 'احفظ المنتجات (3)' }).click();
    await expect(box.getByRole('status').first()).toContainText('اتحفظ 3 منتج');
    for (const name of ['كشري صغير', 'كشري كبير', 'طاجن مكرونة']) await expect(table.filter({ hasText: name })).toHaveCount(1);
  });

  await test.step('both forms fit a small phone, in both languages', async () => {
    const size = page.viewportSize()!;
    await box.getByLabel('صور المنتجات', { exact: true }).setInputFiles([picture('four', [90, 60, 40])]);
    await expect(box.locator('.quick-rows > li')).toHaveCount(1);
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await tooWide(page), 'several products, Arabic').toEqual([]);
    await (await preferences(page)).getByRole('button', { name: /English/ }).click(); await closeMenu(page);
    await expect(box.getByRole('heading', { level: 3 })).toHaveText('Several products at once');
    expect(await tooWide(page), 'several products, English').toEqual([]);
    await page.setViewportSize(size);
  });
  console.assertClean();
});

test('a shop with open orders cannot move its place', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the same refusal on every screen');
  const world = fixture(), console = watchConsole(page);
  await context.grantPermissions(['geolocation']); await context.setGeolocation(inRegion);
  await page.goto(world.baseUrl + '/merchant/settings');
  await signIn(page, world.live.merchant.phone, world.password);
  await page.getByRole('button', { name: /مكان المحل على الخريطة/ }).click();
  const form = page.locator('form.shop-place');
  await form.getByRole('button', { name: 'خد مكاني الحالي' }).click();
  await expect(form.getByRole('status')).toContainText('المكان اتاخد');
  await form.getByRole('button', { name: 'احفظ المكان' }).click();
  await expect(page.locator('.portal-error')).toContainText('الفرع عنده طلبات شغالة.');
  await expect(page.locator('.portal-error')).toBeInViewport();
  console.assertClean();
});

test('the place is taken also when the code of the map does not arrive, and one press brings the map', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'the same on every screen; a phone is where the signal is weak');
  const world = fixture();
  await context.grantPermissions(['geolocation']); await context.setGeolocation(inRegion);
  await page.goto(world.baseUrl + '/vendors');
  await signIn(page, world.superAdmin.phone, world.password);
  await chooseRegion(page, world.shops.region.id);
  const picker = page.locator('.place-picker'), code = '**/_next/static/chunks/**';
  let lost = 0; await context.route(code, route => { lost++; return route.abort(); });
  await page.getByRole('button', { name: 'إضافة محل' }).click();
  await expect(picker).toContainText('الخريطة ماحمّلتش.');
  expect(lost).toBeGreaterThan(0);
  await expect(picker.locator('.place-map')).toHaveCount(0);
  await picker.getByRole('button', { name: 'خد مكاني الحالي' }).click();
  await expect(picker.getByText('المكان اتاخد، بفرق أقل من 12 متر.')).toBeVisible();
  await expect.poll(() => placed(page)).toBe('28.123456,30.754321');
  await context.unroute(code);
  await picker.getByRole('button', { name: 'حمّل الخريطة تاني' }).click();
  await expect(picker.getByRole('button', { name: /مكان المحل\. حرّك العلامة بالأسهم/ })).toBeVisible();
});
