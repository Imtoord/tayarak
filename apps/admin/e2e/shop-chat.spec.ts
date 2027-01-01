import { expect } from '@playwright/test';
import { expectAccessible, fixture, signIn, test, tooWide, watchConsole } from './support';

// What a shop can do with one message (docs/production/CHAT.md): call the number in it, copy, react and reply.
test('a shop calls the number in a customer’s message, reacts to it and answers it', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page), shop = world.chats[testInfo.project.name === 'mobile' ? 'mobile' : 'desktop'];
  await page.goto(world.baseUrl + '/merchant/pharmacy-chats');
  await signIn(page, shop.phone, world.password);
  // One customer has written, however many messages: the number is beside the menu's link, or on «المزيد» on a phone.
  const count = page.locator('.sidebar .nav-link[href="/merchant/pharmacy-chats"] .nav-count, .menu-toggle .nav-count').filter({ visible: true });
  await expect(count).toHaveText('1');
  await page.getByRole('button', { name: new RegExp(shop.customer) }).click();
  await expect(count).toHaveCount(0);
  const log = page.getByRole('list', { name: 'الرسايل' }), asked = log.locator('.chat-bubble').first(), options = asked.getByRole('button', { name: 'خيارات' });
  await expect(asked.getByRole('link', { name: '010 1234 5678' })).toHaveAttribute('href', 'tel:01012345678');
  await options.click();
  await expect(asked.getByRole('button', { name: 'نسخ الرسالة' })).toBeVisible(); await expect(asked.getByRole('button', { name: 'بلّغ' })).toBeVisible();
  await expectAccessible(page, testInfo, 'shop-chat'); expect(await tooWide(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('options.png') });

  await asked.getByRole('button', { name: '👍' }).click();
  await expect(asked.getByRole('list', { name: 'تفاعل' })).toHaveText('👍');
  await options.click(); await asked.getByRole('button', { name: '👍' }).click(); // the same one again takes it back
  await expect(asked.getByRole('list', { name: 'تفاعل' })).toHaveCount(0);
  await options.click(); await asked.getByRole('button', { name: '🙏' }).click();

  await options.click(); await asked.getByRole('button', { name: 'رد على الرسالة' }).click();
  const box = page.getByLabel('رسالتك');
  await expect(box).toBeFocused(); await expect(page.locator('.chat-replying')).toContainText('رن على');
  await box.fill('حاضر، هنرن عليك'); await page.getByRole('button', { name: 'إرسال', exact: true }).click();
  const answer = log.locator('.chat-bubble').nth(1);
  await expect(answer).toContainText('حاضر، هنرن عليك'); await expect(answer.getByRole('blockquote')).toContainText('لما الأكل يجهز');
  await expect(page.locator('.chat-replying')).toHaveCount(0);
  await expectAccessible(page, testInfo, 'shop-chat-answered'); expect(await tooWide(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('answered.png') });
  console.assertClean();
});
