import { expect } from '@playwright/test';
import { chooseRegion, expectAccessible, fixture, openScreen, signIn, test, tooWide, watchConsole } from './support';

// «الأقسام والأنواع» (docs/production/SHOP_KINDS.md): the owner adds a type of shop, a home category and a menu section on one page.
test('staff add a shop type and give it to a shop, a home category, and a section of a menu', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const world = fixture(), console = watchConsole(page), mobile = testInfo.project.name === 'mobile', tag = `${world.run}-${mobile ? 'm' : 'd'}`.slice(-14);
  await page.goto(world.baseUrl + '/categories');
  await signIn(page, world.superAdmin.phone, world.password);
  await chooseRegion(page, world.region.id);
  const kind = `نوع ${tag}`, card = page.locator('.case-card').filter({ hasText: kind }), done = page.locator('.portal-success');
  const shop = async () => { await page.getByRole('combobox', { name: 'المحل' }).click(); await page.getByRole('option', { name: world.branch }).click(); };

  await test.step('a new type: a name that is fixed is refused, then a picture and a save', async () => {
    await page.getByRole('button', { name: 'نوع جديد' }).click();
    const form = page.locator('form.edit-form');
    await form.getByLabel('اسم النوع بالعربي').fill('صيدلية');
    await form.getByLabel('الاسم بالإنجليزي').fill('Synthetic type');
    await form.getByRole('button', { name: 'حفظ النوع' }).click();
    await expect(form.getByRole('alert')).toContainText('اختار رمز للنوع.');
    await form.getByRole('button', { name: 'رمز 🥬' }).click();
    await expectAccessible(page, testInfo, 'new-type');
    await form.getByRole('button', { name: 'حفظ النوع' }).click();
    await expect(page.locator('.status-answer')).toContainText('النوع ده موجود قبل كده.');
    await form.getByLabel('اسم النوع بالعربي').fill(kind);
    await form.getByRole('button', { name: 'حفظ النوع' }).click();
    await expect(done).toContainText('النوع اتضاف.');
    await expect(card).toContainText('مفيش محلات');
  });
  await test.step('the type is a choice in «إضافة محل»', async () => {
    await openScreen(page, 'المحلات', 'المحلات');
    await page.getByRole('button', { name: 'إضافة محل' }).click();
    await page.locator('form.edit-form').getByRole('combobox', { name: 'النوع' }).click();
    await expect(page.getByRole('option', { name: kind })).toBeVisible();
    await page.keyboard.press('Escape');
    await openScreen(page, 'الأقسام والأنواع', 'الأقسام والأنواع');
  });
  await test.step('a section: chosen products, a new name, then none', async () => {
    await page.getByRole('button', { name: 'أقسام المنيو' }).click();
    await shop();
    await page.getByRole('button', { name: 'قسم جديد' }).click();
    const form = page.locator('form.edit-form');
    await form.getByLabel('اسم القسم الجديد').fill(`قسم ${tag}`);
    await form.getByRole('button', { name: 'حفظ القسم' }).click();
    await expect(form.getByRole('alert')).toContainText('اختار منتج واحد على الأقل.');
    await form.getByRole('checkbox').first().check();
    await expectAccessible(page, testInfo, 'new-section');
    await form.getByRole('button', { name: 'حفظ القسم' }).click();
    const row = page.locator('.section-list > li').filter({ hasText: tag });
    await expect(row).toContainText('منتجات: 1');
    await row.getByRole('button', { name: /غيّر اسم قسم/ }).click();
    await row.getByLabel('الاسم الجديد').fill(`بعد ${tag}`);
    await row.getByRole('button', { name: 'حفظ الاسم' }).click();
    await expect(row).toContainText(`بعد ${tag}`);
  });
  await test.step('a home category gathers that section with one press', async () => {
    await page.getByRole('button', { name: 'فئات الرئيسية' }).click();
    await page.getByRole('button', { name: 'فئة جديدة' }).click();
    const form = page.locator('form.edit-form');
    await form.getByLabel('الاسم بالعربي').fill(`فئة ${tag}`);
    await form.getByLabel('الاسم بالإنجليزي').fill('Synthetic');
    await form.getByRole('button', { name: `بعد ${tag}` }).click();
    await expect(form.getByLabel('أقسام المحلات اللي بتجمعها')).toHaveValue(`بعد ${tag}`);
    await expectAccessible(page, testInfo, 'new-home-category');
    await form.getByRole('button', { name: 'حفظ الفئة' }).click();
    await expect(page.locator('.case-card').filter({ hasText: `فئة ${tag}` })).toBeVisible();
    expect(await tooWide(page)).toEqual([]);
  });
  await test.step('what was made goes again', async () => {
    const home = page.locator('.case-card').filter({ hasText: `فئة ${tag}` });
    await home.getByRole('button', { name: /^شيل فئة/ }).click();
    await home.getByLabel('سبب شيل الفئة').fill('اختبار'); await home.getByRole('button', { name: 'شيل', exact: true }).click();
    await expect(home).toHaveCount(0);
    await page.getByRole('button', { name: 'أقسام المنيو' }).click();
    await shop();
    const row = page.locator('.section-list > li').filter({ hasText: tag });
    await row.getByRole('button', { name: /^شيل قسم/ }).click(); await row.getByRole('button', { name: 'شيل القسم' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('button', { name: 'أنواع المحلات' }).click();
    await card.getByRole('button', { name: /^شيل نوع/ }).click();
    await card.getByLabel('سبب شيل النوع').fill('اختبار'); await card.getByRole('button', { name: 'شيل', exact: true }).click();
    await expect(card).toHaveCount(0);
  });
  console.assertClean();
});
