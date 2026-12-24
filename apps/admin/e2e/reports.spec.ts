import { expect } from '@playwright/test';
import { expectAccessible, fixture, signIn, test, tooWide, watchConsole } from './support';

// Every conversation's reports are in one list (docs/production/STAFF_INBOX.md): this one comes from a chat with a
// pharmacy that has no order.
test('support reads a pharmacy’s reported message, pauses its conversation, and takes the pause back', async ({ page }, testInfo) => {
  const world = fixture(), console = watchConsole(page, 502), report = world.reports[testInfo.project.name === 'mobile' ? 'mobile' : 'desktop'];
  const card = page.locator('article.case-card').filter({ hasText: report.branch }), states = page.getByRole('group', { name: 'حالة البلاغ' });
  await page.goto(world.baseUrl + '/support/reports');
  await signIn(page, world.staff.support.phone, world.password);
  await expect(card).toContainText('محادثة مع صيدلية'); await expect(card).toContainText(report.shop); await expect(card).toContainText('بانتظار المراجعة');
  await expect(card).not.toContainText(report.body); // the list says where, never the words
  await card.getByRole('button', { name: 'مراجعة الرسالة' }).click();
  await expect(card).toContainText(report.reason); await expect(card.getByRole('blockquote')).toContainText(`المحل: ${report.body}`);
  await expect(card.getByRole('button', { name: 'إيقاف الإرسال للمراجعة' })).toBeDisabled();
  await expectAccessible(page, testInfo, 'reports'); expect(await tooWide(page)).toEqual([]);
  const why = card.getByLabel('سبب القرار'), pause = card.getByRole('button', { name: 'إيقاف الإرسال للمراجعة' });
  await why.fill('مراجعة تجريبية');
  // A decision that did not arrive says so, and keeps the message and the reason on the page.
  await page.route('**/api/chat-reports/*', route => route.request().method() === 'POST' ? route.fulfill({ status: 502, body: '' }) : route.fallback(), { times: 1 });
  await pause.click();
  await expect(page.locator('.portal-error')).toBeVisible(); await expect(why).toHaveValue('مراجعة تجريبية');
  await pause.click();
  await expect(card).toHaveCount(0); // decided: it waits no more

  await states.getByRole('button', { name: 'الكل' }).click();
  await expect(card).toContainText('الإرسال موقوف للمراجعة');
  await card.getByRole('button', { name: 'مراجعة الرسالة' }).click();
  await card.getByLabel('سبب القرار').fill('مفيش مشكلة');
  await card.getByRole('button', { name: 'رفض البلاغ وإلغاء إيقافه' }).click();
  await expect(card).toContainText('تم رفض البلاغ');
  console.assertClean();
});
