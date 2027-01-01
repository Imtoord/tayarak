import { expect } from '@playwright/test';
import { expectAccessible, fixture, openScreen, signIn, signOut, test, tooWide, watchConsole } from './support';

// A clinic's day (docs/production/CLINICS.md): the desk runs the queue, then the doctor changes the prices and the hours.
test('the desk runs the queue of a clinic, and the doctor sets its prices and hours', async ({ page }, testInfo) => {
  testInfo.setTimeout(180_000);
  const world = fixture(), console = watchConsole(page), phone = testInfo.project.name === 'mobile', clinic = world.clinics[phone ? 'mobile' : 'desktop'];
  const check = async (name: string) => { await expectAccessible(page, testInfo, name); expect(await tooWide(page), name).toEqual([]); await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: !(await page.locator('dialog[open]').count()) }); };
  const row = (name: string) => page.locator('.queue-table tbody tr').filter({ hasText: name }), now = page.getByRole('region', { name: 'اللي عند الدكتور' });

  await page.goto(world.baseUrl + '/merchant'); // even from a shop's address, a clinic's person lands on the queue
  await signIn(page, clinic.reception, world.password);
  await expect(page.locator('.topbar h1')).toHaveText('الدور النهارده');
  await expect(now.getByText('أمينة عبد الله')).toBeVisible(); await expect(now.locator('.now-next')).toContainText('هدى مصطفى');
  await expect(page.getByText('إيراد النهارده')).toHaveCount(0); await expect(page.getByRole('link', { name: 'الأسعار والمواعيد' })).toHaveCount(0); await expect(page.getByRole('link', { name: 'المنتجات' })).toHaveCount(0);
  await check('1-queue');

  await now.getByRole('button', { name: 'خلصت، دخّل اللي بعده' }).click();
  await expect(now.locator('.now-who')).toContainText('هدى مصطفى'); await expect(now.locator('.now-next')).toContainText('كريم عادل');
  await row('سعاد إبراهيم').getByRole('button', { name: 'وصل', exact: true }).click(); await expect(row('سعاد إبراهيم')).toContainText('في العيادة');
  await page.getByRole('button', { name: 'خطوات تانية لـياسين طارق' }).click(); await expect(page.locator('.queue-phone')).toBeVisible(); await check('2-more');
  await page.getByRole('button', { name: 'ماحضرش' }).click(); await expect(row('ياسين طارق')).toHaveCount(0);

  await page.getByRole('button', { name: 'ضيف مريض' }).click();
  const sheet = page.getByRole('dialog'); await sheet.getByLabel('الموبايل').fill(clinic.family);
  await expect(sheet.getByRole('radio', { name: /مروة علي/ })).toBeChecked(); await expect(sheet.getByText('هياخد دور رقم 9', { exact: false })).toBeVisible();
  await sheet.getByRole('radio', { name: /إعادة/ }).check(); await check('3-add');
  await sheet.getByRole('button', { name: 'ضيفه للدور' }).click(); await expect(row('مروة علي')).toContainText('75.00');
  await expect(sheet).toHaveCount(0);

  await page.getByRole('button', { name: 'الدكتور متأخر' }).click(); await check('4-delay'); await page.getByRole('button', { name: 'سجّل التأخير' }).click(); await expect(page.getByText('الدكتور متأخر لحد')).toBeVisible();
  await page.getByRole('button', { name: 'اقفل النهارده' }).click(); await check('5-close'); await sheet.getByRole('button', { name: 'اقفل النهارده' }).click();
  await expect(page.getByText('العيادة مقفولة النهارده')).toBeVisible(); await expect(row('مروة علي')).toContainText('اتلغى علشان العيادة قفلت'); await check('6-closed');
  await page.getByRole('button', { name: 'افتح تاني' }).click(); await expect(page.getByText('العيادة مقفولة النهارده')).toHaveCount(0);
  await row('مروة علي').getByRole('button', { name: 'رجّعه للدور' }).click();
  await page.getByRole('button', { name: /^الدور \d/ }).click(); await expect(row('مروة علي')).toContainText('لسه جاي');
  await page.emulateMedia({ colorScheme: 'dark' }); await check('6-dark'); await page.emulateMedia({ colorScheme: 'light' });
  await signOut(page);

  await signIn(page, clinic.doctor, world.password);
  await expect(page.locator('.topbar h1')).toHaveText('الدور النهارده'); await expect(page.getByText('إيراد النهارده')).toBeVisible(); await expect(row('كريم عادل')).toContainText('أول مرة'); await check('7-doctor');
  await openScreen(page, 'الأسعار والمواعيد', 'الأسعار والمواعيد');
  await expect(page.getByRole('textbox', { name: 'الكشف', exact: true })).toHaveValue('150'); await check('8-settings');
  await page.getByRole('textbox', { name: 'الكشف', exact: true }).fill('200'); await page.getByRole('button', { name: '10 أيام' }).click();
  await page.getByRole('button', { name: 'احفظ', exact: true }).filter({ visible: true }).click(); await expect(page.locator('.portal-success')).toContainText('اتحفظ.'); await check('9-saved');
  await openScreen(page, 'الدور النهارده', 'الدور النهارده'); await openScreen(page, 'الأسعار والمواعيد', 'الأسعار والمواعيد'); await expect(page.getByRole('textbox', { name: 'الكشف', exact: true })).toHaveValue('200');
  console.assertClean();
});
