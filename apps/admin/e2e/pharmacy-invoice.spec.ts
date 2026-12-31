import { expect } from '@playwright/test';
import { expectAccessible, fixture, signIn, test, tooWide, watchConsole } from './support';

// A pharmacist answers a prescription with an invoice, corrects it, cancels it, and prepares the one that was ordered
// (docs/production/PHARMACY_INVOICES.md). Synthetic medicines only.
test('a pharmacy writes an invoice beside the prescription, corrects it, and prepares an ordered one', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), shop = world.prescriptions[testInfo.project.name === 'mobile' ? 'mobile' : 'desktop'];
  const look = async (name: string) => { await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true }); await expectAccessible(page, testInfo, name); expect(await tooWide(page)).toEqual([]);
    // A medicine's name never runs under what stands beside it, such as «مش متوفر».
    expect(await page.locator('.invoice-lines li').evaluateAll(rows => rows.filter(row => { const [name, beside] = [...row.children]; return name && beside && (name.scrollWidth > name.clientWidth + 1 || (name.firstElementChild ?? name).getBoundingClientRect().left < beside.getBoundingClientRect().right - 1); }).map(row => row.textContent))).toEqual([]); };
  await page.goto(world.baseUrl + '/merchant/pharmacy-chats');
  await signIn(page, shop.phone, world.password);
  await page.getByRole('button', { name: new RegExp(shop.customer) }).click();
  await expect(page.locator('.chat-log img')).toBeVisible();
  await page.getByRole('button', { name: 'اعمل فاتورة' }).click();

  await expect(page.locator('.prescription img')).toBeVisible();
  await page.getByRole('button', { name: 'لف الصورة' }).click(); await page.getByRole('button', { name: 'كبّر الصورة' }).click();
  await page.getByLabel('اسم الدوا').fill('دوا تجريبي للاختبار'); await page.getByLabel('الكمية').fill('2'); await page.getByLabel('سعر الواحدة').fill('45.5');
  await page.getByRole('button', { name: 'دوا تاني' }).click();
  const second = page.getByRole('group', { name: 'دوا رقم 2' }); await second.getByLabel('اسم الدوا').fill('Sampletadinewithaverylongname شراب ناقص'); await second.getByRole('button', { name: 'مش متوفر' }).click();
  await expect(page.locator('.invoice-form .case-total')).toContainText('91');
  await page.getByRole('checkbox').check();
  await look('invoice-form');
  await page.getByRole('button', { name: 'ابعت الفاتورة' }).click();

  // Back in the conversation the newest message is the invoice, waiting for its customer.
  const card = page.locator('.chat-bubble').last().getByRole('group', { name: /فاتورة رقم/ });
  await expect(card).toContainText('مستنية العميل'); await expect(card.locator('.case-total')).toBeInViewport(); await expect(card).toContainText('Sampletadinewithaverylongname شراب ناقص');
  const first = (await card.locator('.invoice-head bdi').textContent())!;
  await look('invoice-in-chat');
  await page.getByRole('button', { name: 'عدّلها' }).click();
  await page.getByRole('group', { name: 'دوا رقم 1' }).getByLabel('الكمية').fill('1'); await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'ابعت الفاتورة' }).click();

  // The page of invoices: the new one waits, the old one says what replaced it.
  await page.goto(world.baseUrl + '/merchant/invoices'); await signIn(page, shop.phone, world.password);
  const waiting = page.locator('.case-card'); await expect(waiting).toHaveCount(1); await expect(waiting).not.toContainText(first); await expect(waiting).toContainText('45.5');
  await look('invoices');
  await page.getByRole('button', { name: 'إلغاء الفاتورة' }).click(); await page.getByRole('button', { name: 'الغيها' }).click();
  await expect(page.getByText('مفيش فواتير هنا')).toBeVisible();
  await page.getByRole('button', { name: 'ملغية' }).click(); await expect(waiting).toHaveCount(2); await expect(page.getByText(/بدالها فاتورة رقم/)).toBeVisible();

  // The ordered one, on the board: ready only after both checks.
  await page.goto(world.baseUrl + '/merchant'); await signIn(page, shop.phone, world.password);
  if (testInfo.project.name === 'mobile') await page.locator('.board-tabs button').filter({ hasText: 'بيتجهز' }).click();
  const order = page.locator('.order-card').filter({ hasText: shop.ordered });
  await expect(order).toContainText('دوا تجريبي قديم'); await expect(order).toContainText('روشتة');
  const ready = order.getByRole('button', { name: 'الطلب جاهز' }); await expect(ready).toBeDisabled();
  for (const box of await order.getByRole('checkbox').all()) await box.check();
  await look('invoice-order');
  await ready.click(); await expect(order.getByRole('button', { name: 'الطلب جاهز' })).toHaveCount(0);
  console.assertClean();
});
