import { expect } from '@playwright/test';
import { closeMenu, expectAccessible, fixture, openMenu, openScreen, pick, signIn, signOut, test, tooWide, watchConsole } from './support';

// The clinic's pages beside the queue (docs/production/CLINICS.md): the desk books another day; the doctor sees the
// patients and the revenue, and runs the staff.
test('the desk works on the days to come, and the doctor on the patients, the revenue and the staff', async ({ page }, testInfo) => {
  testInfo.setTimeout(180_000);
  const world = fixture(), console = watchConsole(page), clinic = world.clinics[testInfo.project.name === 'mobile' ? 'mobile' : 'desktop'];
  const check = async (name: string) => { await expectAccessible(page, testInfo, name); expect(await tooWide(page), name).toEqual([]); await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: !(await page.locator('dialog[open]').count()) }); };
  const long = (day: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
  const sheet = page.getByRole('dialog'), panel = page.locator('.side-panel'), row = (name: string) => page.locator('.data-table tbody tr').filter({ hasText: name });

  await page.goto(world.baseUrl + '/clinic'); await signIn(page, clinic.reception, world.password); await expect(page.locator('.topbar h1')).toHaveText('الدور النهارده');
  for (const name of ['المرضى', 'الإيرادات والتقرير', 'موظفين العيادة']) await expect(page.getByRole('link', { name })).toHaveCount(0);
  await openScreen(page, 'الأيام الجاية', 'الأيام الجاية'); await expect(row(long(clinic.ahead))).toContainText('مستنيين تأكيد: 1'); await check('30-days');
  await row(long(clinic.ahead)).getByRole('button').click(); await expect(panel).toContainText('ليلى سمير'); await check('31-day');
  await panel.getByRole('button', { name: 'أكّد' }).click(); await expect(row(long(clinic.ahead))).toContainText('فيه أماكن'); await expect(panel.getByRole('button', { name: 'اقفل اليوم ده' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'احجز في اليوم ده' }).click(); await sheet.getByLabel('الموبايل').fill(clinic.newStaff); await expect(sheet.getByText('هياخد دور رقم 3', { exact: false })).toBeVisible();
  await sheet.getByLabel('اسم المريض').fill('منى صلاح'); await sheet.getByLabel('السن (اختياري)').fill('40'); await sheet.getByRole('button', { name: 'أنثى' }).click(); await check('32-book');
  await sheet.getByRole('button', { name: 'احجزله' }).click(); await expect(panel).toContainText('منى صلاح'); await expect(page.locator('.portal-success')).toContainText('منى صلاح اتحجز يوم'); await signOut(page);

  // One computer at the desk: whoever signs in next goes on from the page it was left on.
  await signIn(page, clinic.doctor, world.password); await expect(page.locator('.topbar h1')).toHaveText('الأيام الجاية');
  await openScreen(page, 'المرضى', 'المرضى'); await expect(row('مروة علي')).toContainText('لحد'); await check('33-patients');
  await page.getByRole('searchbox', { name: 'اسم المريض أو موبايله' }).fill('مروه'); await expect(row('محمود السيد')).toHaveCount(0); await expect(row('مروة علي')).toBeVisible();
  await page.getByRole('searchbox', { name: 'اسم المريض أو موبايله' }).fill('رانيا'); await row('رانيا فوزي').getByRole('button').click(); await expect(panel).toContainText('الإعادة بـ'); await check('34-patient');
  await panel.getByRole('button', { name: 'احجز دور' }).click(); await pick(page, sheet.getByRole('combobox', { name: 'اليوم' }), clinic.ahead); await expect(sheet.getByRole('radio', { name: /إعادة/ })).toBeChecked(); await check('35-book-patient');
  await sheet.getByRole('button', { name: 'احجزله' }).click(); await expect(sheet).toHaveCount(0); await expect(panel.locator('.visit-list')).toContainText('لسه جاي');

  await openScreen(page, 'الإيرادات والتقرير', 'الإيرادات والتقرير'); await expect(page.locator('.kpi')).toHaveCount(8); await check('36-report');
  await page.getByRole('button', { name: 'النهارده', exact: true }).click(); await expect(page.locator('.kpi').first()).toContainText('إيراد النهارده');

  await openScreen(page, 'موظفين العيادة', 'موظفين العيادة'); await page.getByRole('button', { name: 'ضيف موظف' }).click(); await sheet.getByLabel('الاسم').fill('نورا تجريبي'); await sheet.getByLabel('الموبايل').fill(clinic.newStaff); await check('37-add-staff');
  await sheet.getByRole('button', { name: 'ضيف الموظف' }).click(); await expect(row('نورا تجريبي')).toContainText('لسه ما دخلش'); await row('نورا تجريبي').getByRole('button', { name: 'كود التفعيل' }).click(); await expect(page.locator('.invitation')).toBeVisible(); await page.getByRole('button', { name: 'خلصت', exact: true }).click(); await check('38-staff');
  await page.getByRole('switch', { name: 'نورا تجريبي شغال' }).click(); await page.getByRole('button', { name: 'أيوه، وقّفه' }).click(); await expect(page.getByRole('switch', { name: 'نورا تجريبي شغال' })).toHaveAttribute('aria-checked', 'false');
  // The help is at the foot of the menu, beside the account.
  await openMenu(page); await page.locator('.sidebar-user').filter({ visible: true }).getByRole('link', { name: 'مساعدة', exact: true }).click(); await expect(page.locator('.topbar h1')).toHaveText('المساعدة'); await closeMenu(page); await page.getByRole('button', { name: 'اطلب مساعدة' }).click(); await pick(page, page.getByRole('combobox', { name: 'المشكلة في إيه؟' }), 'OTHER'); await page.getByLabel('احكيلنا اللي حصل').fill('سؤال تجريبي من العيادة'); await check('39-help');
  await page.getByRole('button', { name: 'إرسال' }).click(); await expect(page.locator('.case-grid')).toContainText('سؤال تجريبي من العيادة');
  console.assertClean();
});
