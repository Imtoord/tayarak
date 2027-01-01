import { expect } from '@playwright/test';
import { weekdayNames } from '../src/app/branch-hours.mjs';
import { expectAccessible, fixture, openScreen, signIn, test, tooWide, watchConsole } from './support';

// What people do on a messy day (docs/production/CLINICS.md, «What people do»): the desk and the doctor at the same time,
// each at their own screen of one clinic.
test('the desk and the doctor work through a messy day together', async ({ page, browser }, testInfo) => {
  testInfo.setTimeout(180_000);
  const world = fixture(), { busy } = world.clinics[testInfo.project.name === 'mobile' ? 'mobile' : 'desktop'], other = await browser.newContext({ viewport: page.viewportSize(), locale: 'ar-EG' }), doctor = await other.newPage(), consoles = [watchConsole(page), watchConsole(doctor)];
  const check = async (on: typeof page, name: string) => { await expectAccessible(on, testInfo, name); expect(await tooWide(on), name).toEqual([]); await on.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: !(await on.locator('dialog[open]').count()) }); };
  const row = (on: typeof page, name: string) => on.locator('.queue-table tbody tr').filter({ hasText: name }), sheet = page.getByRole('dialog'), soon = { timeout: 15_000 };
  await page.goto(world.baseUrl + '/clinic'); await signIn(page, busy.reception, world.password); await doctor.goto(world.baseUrl + '/clinic'); await signIn(doctor, busy.doctor, world.password);
  await expect(doctor.getByText('إيراد النهارده')).toBeVisible();

  // Yesterday the desk went home without finishing the queue.
  await expect(page.getByText('ماتسجلش مين كشف: 2')).toBeVisible(); await check(page, '1-unfinished'); await page.getByRole('button', { name: 'سجّل مين كشف' }).click();
  await expect(sheet.getByRole('checkbox', { name: /شيماء امبارح/ })).toBeChecked(); await expect(sheet.getByRole('checkbox', { name: /وليد امبارح/ })).not.toBeChecked(); await check(page, '2-who-was-seen');
  await sheet.getByRole('button', { name: 'احفظ' }).click(); await expect(sheet).toHaveCount(0); await expect(page.getByText('ماتسجلش مين كشف')).toHaveCount(0); await expect(doctor.getByText('ماتسجلش مين كشف')).toHaveCount(0, soon);

  // Pressed «وصل» for the wrong person, and an examination that is a follow-up.
  const more = () => page.getByRole('button', { name: 'خطوات تانية لـكريم راجع' }).click();
  await more(); await page.getByRole('button', { name: 'لسه ما وصلش' }).click(); await expect(row(page, 'كريم راجع')).toContainText('لسه جاي'); await expect(row(doctor, 'كريم راجع')).toContainText('لسه جاي', soon);
  await row(page, 'كريم راجع').getByRole('button', { name: 'وصل', exact: true }).click(); await expect(row(page, 'كريم راجع')).toContainText('في العيادة');
  await more(); await page.getByRole('button', { name: 'خليها إعادة' }).click(); await check(page, '3-follow-up'); await page.getByRole('button', { name: 'أيوه، غيّرها' }).click(); await expect(row(page, 'كريم راجع')).toContainText('75.00'); await expect(row(doctor, 'كريم راجع')).toContainText('75.00', soon);
  // The one inside was never examined here, so the service keeps the examination.
  await page.getByRole('button', { name: 'دي إعادة مش كشف؟' }).click(); await page.getByRole('button', { name: 'أيوه، غيّرها' }).click(); await expect(page.getByText('الزيارة دي كشف مش إعادة', { exact: false })).toBeVisible();

  // An old man without a mobile takes the last place; only the doctor adds one more.
  await page.getByRole('button', { name: 'ضيف مريض' }).click(); await sheet.getByRole('switch', { name: 'مش معاه موبايل' }).click(); await sheet.getByLabel('اسم المريض').fill('عم صابر'); await check(page, '4-no-mobile');
  await sheet.getByRole('button', { name: 'ضيفه للدور' }).click(); await expect(row(page, 'عم صابر')).toContainText('في العيادة'); await expect(row(page, 'عم صابر').getByRole('link')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ضيف مريض' })).toBeDisabled(); await expect(page.getByText('الدكتور بس يقدر يضيف حد زيادة', { exact: false })).toBeVisible(); await check(page, '5-full');
  await expect(row(doctor, 'عم صابر')).toBeVisible(soon); await doctor.getByRole('button', { name: 'ضيف مريض' }).click(); const his = doctor.getByRole('dialog'); await his.getByRole('switch', { name: 'مش معاه موبايل' }).click(); await his.getByLabel('اسم المريض').fill('قريب الدكتور'); await check(doctor, '6-one-more');
  await his.getByRole('button', { name: 'ضيفه للدور' }).click(); await expect(row(doctor, 'قريب الدكتور')).toBeVisible(); await expect(row(page, 'قريب الدكتور')).toBeVisible(soon);

  // Both press «خلصت» for the same patient: one goes in, not two.
  for (const on of [page, doctor]) await expect(on.locator('.now-next')).toContainText('كريم راجع', soon);
  await Promise.all([page.locator('.now-card .primary').click(), doctor.locator('.now-card .primary').click()]);
  for (const on of [page, doctor]) { await expect(on.locator('.now-who')).toContainText('كريم راجع', soon); await expect(on.locator('.now-next')).toContainText('عم صابر', soon); }

  // The doctor stops working on a day that somebody is booked on.
  await openScreen(doctor, 'الأسعار والمواعيد', 'الأسعار والمواعيد'); await doctor.getByRole('switch', { name: `شغل يوم ${weekdayNames[busy.weekday]}` }).click(); await doctor.getByRole('button', { name: 'احفظ', exact: true }).filter({ visible: true }).click();
  await expect(doctor.getByText('مابقاش يوم شغل: 1', { exact: false })).toBeVisible(); await check(doctor, '7-stranded'); await doctor.getByRole('button', { name: 'الغي حجوزات اليوم ده وبلّغهم' }).click(); await expect(doctor.getByText('مابقاش يوم شغل', { exact: false })).toHaveCount(0);

  // The doctor gives an urgent examination its own price; from then on the desk lets one in first, full day or not.
  await doctor.getByRole('textbox', { name: 'الكشف المستعجل (اختياري)' }).fill('300'); await check(doctor, '8-urgent-price'); await doctor.getByRole('button', { name: 'احفظ', exact: true }).filter({ visible: true }).click(); await expect(doctor.locator('.portal-success')).toContainText('اتحفظ.');
  await expect(page.getByRole('button', { name: 'ضيف مريض' })).toBeEnabled(soon); await page.getByRole('button', { name: 'ضيف مريض' }).click(); await sheet.getByRole('switch', { name: 'مش معاه موبايل' }).click(); await sheet.getByLabel('اسم المريض').fill('حالة طارئة');
  await expect(sheet.getByRole('radio', { name: /كشف مستعجل/ })).toBeChecked(); await expect(sheet.getByRole('radio', { name: /إعادة/ })).toBeDisabled(); await check(page, '9-urgent'); await sheet.getByRole('button', { name: 'ضيفه للدور' }).click(); await expect(page.locator('.now-next')).toContainText('حالة طارئة'); await expect(row(page, 'حالة طارئة')).toContainText('300.00');

  // The desk takes less from one patient and nothing from another; the doctor sees it and who did it.
  const lower = async (name: string) => { await page.getByRole('button', { name: `خطوات تانية لـ${name}` }).click(); await page.locator('.row-detail').getByRole('button', { name: 'نزّل السعر' }).click(); };
  await lower('عم صابر'); await sheet.getByLabel('هيدفع كام؟').fill('100'); await check(page, '10-lower-price'); await sheet.getByRole('button', { name: 'احفظ السعر' }).click(); await expect(row(page, 'عم صابر')).toContainText('بدل 150.00'); await check(page, '11-lowered');
  await lower('قريب الدكتور'); await sheet.getByRole('button', { name: 'اعفيه، مجانًا' }).click(); await expect(row(page, 'قريب الدكتور')).toContainText('مجانًا');
  await openScreen(doctor, 'الدور النهارده', 'الدور النهارده'); await doctor.getByRole('button', { name: 'خطوات تانية لـعم صابر' }).click(); await expect(doctor.locator('.queue-phone')).toContainText('السعر نزّله استقبال زحمة'); await check(doctor, '12-doctor-sees-who');
  for (const one of consoles) one.assertClean(); await other.close();
});
