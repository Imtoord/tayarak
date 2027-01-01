import { expect } from '@playwright/test';
import { chooseRegion, expectAccessible, fixture, openScreen, pick, picture, signIn, signOut, test, tooWide, watchConsole } from './support';

// Clinics as Tayarak's staff see them (docs/production/CLINICS.md): a new clinic with its doctor, the switch, use and complaints.
test('staff add a clinic, its doctor sets it up, and staff switch it on', async ({ page }, testInfo) => {
  testInfo.setTimeout(180_000);
  const world = fixture(), console = watchConsole(page), viewport = testInfo.project.name === 'mobile' ? 'mobile' : 'desktop', mine = world.clinics[viewport], name = `د. جديد ${viewport}`, password = `synthetic-${world.password}`;
  const check = async (step: string) => { await expectAccessible(page, testInfo, step); expect(await tooWide(page), step).toEqual([]); await page.screenshot({ path: testInfo.outputPath(`${step}.png`), fullPage: true }); };
  const row = (text: string) => page.locator('.clinics-table tbody tr:not(.row-detail)').filter({ hasText: text });

  await page.goto(world.baseUrl + '/clinics'); await signIn(page, world.superAdmin.phone, world.password); await chooseRegion(page, world.clinics.region);
  await expect(row(mine.doctorName)).toContainText('أطفال');
  // The other journey (clinic.spec.ts) raises this doctor's price from 150 to 200; nobody touches the quiet one's.
  await expect(row(mine.doctorName)).toContainText(/(150|200) \/ 75/); await expect(row(world.clinics.quiet)).toContainText(/200 \/ مجانًا/); await check('10-clinics');
  // On a phone every clinic takes the same lines: its state stands beside its specialty, whatever the price or the state says.
  // Only a long name may take a second line, above them.
  if (viewport === 'mobile') for (const width of [320, 360, 412]) {
    await page.setViewportSize({ width, height: 840 });
    const lines = await page.locator('.clinics-table tbody tr:has(.clinic-booked)').evaluateAll(rows => rows.map(tr => { const middle = (name: string) => { const box = tr.querySelector(name)!.getBoundingClientRect(); return box.top + box.height / 2; }; return { beside: Math.abs(middle('.clinic-state') - middle('.clinic-specialty')) < 4, below: middle('.clinic-booked') > middle('.clinic-state') + 10, under: tr.getBoundingClientRect().bottom - middle('.clinic-state') }; }));
    expect(lines.length).toBeGreaterThan(1); expect(lines.every(line => line.beside && line.below), `${width}px`).toBe(true); const under = lines.map(line => line.under); expect(Math.max(...under) - Math.min(...under), `${width}px`).toBeLessThan(3); expect(await tooWide(page)).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`10-clinics-${width}.png`), fullPage: true });
  }

  await page.getByRole('link', { name: 'عيادة جديدة' }).click(); await expect(page.locator('.topbar h1')).toHaveText('عيادة جديدة');
  await page.getByLabel('اسم الدكتور').fill(name); await pick(page, page.getByRole('combobox', { name: 'التخصص' }), 'INTERNAL'); await page.getByLabel('اللقب (اختياري)').fill('أخصائي الباطنة'); await page.getByLabel('تليفون العيادة').fill('0882345678'); await page.getByLabel('العنوان').fill('شارع مصطنع للاختبار');
  await page.getByLabel('موبايل الدكتور').fill(world.merchant.phone);
  await page.locator('.clinic-picture input[type=file]').setInputFiles(picture('clinic', [90, 160, 200])); await expect(page.locator('.clinic-picture img')).toBeVisible();
  const save = page.getByRole('button', { name: 'احفظ العيادة' }); await save.click(); await expect(page.locator('.portal-error')).toContainText('حدد مكان العيادة على الخريطة الأول.');
  await page.getByText('معايا المكان من خرايط جوجل').click(); await page.getByLabel('المكان من خرايط جوجل', { exact: true }).fill('28.105, 30.755'); await page.getByRole('button', { name: 'حط العلامة' }).click(); await expect(page.getByText('المكان اتحدد.')).toBeVisible(); await check('11-new-clinic');
  // The phone of a shop is refused once, and then the form asks whether the doctor signs in with that account.
  await save.click(); await expect(page.locator('.portal-error')).toContainText('الرقم ده عليه حساب على البوابة'); await expect(page.getByLabel('الدكتور عنده حساب محل أو عيادة على البوابة، ويدخل بيه')).toBeVisible(); await expect(page.getByLabel('اسم الدكتور')).toHaveValue(name);
  await page.getByLabel('موبايل الدكتور').fill(mine.newDoctor); await save.click();
  await expect(page.getByRole('heading', { name: `عيادة ${name} اتحفظت` })).toBeVisible(); const invitation = await page.locator('.invitation').textContent(), code = /الكود: (\S+)/.exec(invitation ?? '')?.[1] ?? ''; expect(code.length).toBeGreaterThan(5); await check('12-saved');
  await page.getByRole('button', { name: 'خلصت' }).click(); await expect(page.locator('.invitation')).toHaveCount(0); await page.getByRole('link', { name: 'رجوع للعيادات' }).click();
  await expect(row(name)).toContainText('لسه بتتجهز'); await expect(page.getByRole('switch', { name: `تشغيل ${name}` })).toBeDisabled();
  await page.getByRole('button', { name: `تفاصيل ${name}` }).click(); await expect(page.getByRole('img', { name: `صورة عيادة ${name}` })).toBeVisible(); await expect(page.getByText('لسه ما فعّلش حسابه')).toBeVisible(); await check('13-details');
  await page.getByRole('button', { name: 'عدّل البيانات' }).click(); await page.locator('.row-detail').getByLabel('اللقب (اختياري)').fill('استشاري الباطنة'); await page.getByRole('button', { name: 'احفظ التعديل' }).click(); await expect(page.locator('.clinic-facts')).toContainText('استشاري الباطنة');
  await signOut(page);

  await page.getByRole('button', { name: 'معايا كود تفعيل' }).click(); await page.getByLabel('رقم الموبايل').fill(mine.newDoctor); await page.getByLabel('كود التفعيل').fill(code); await page.getByLabel('كلمة المرور الجديدة').fill(password); await page.getByRole('button', { name: 'تفعيل الحساب' }).click();
  await expect(page.getByRole('button', { name: 'تسجيل الدخول' })).toBeVisible(); await signIn(page, mine.newDoctor, password); await expect(page.locator('.topbar h1')).toHaveText('الدور النهارده');
  await openScreen(page, 'الأسعار والمواعيد', 'الأسعار والمواعيد'); await page.getByRole('textbox', { name: 'الكشف', exact: true }).fill('120'); await page.getByRole('textbox', { name: 'الإعادة', exact: true }).fill('0'); await page.getByRole('switch', { name: 'شغل يوم السبت' }).click();
  await page.getByRole('button', { name: 'احفظ', exact: true }).filter({ visible: true }).click(); await expect(page.locator('.portal-success')).toContainText('اتحفظ.'); await signOut(page);

  await signIn(page, world.superAdmin.phone, world.password); await expect(page.locator('.topbar h1')).toHaveText('نظرة عامة'); await openScreen(page, 'العيادات', 'العيادات'); if (await page.getByRole('heading', { name: 'اختار المنطقة الأول' }).count()) await chooseRegion(page, world.clinics.region);
  await expect(row(name)).toContainText('120 / مجانًا'); await page.getByRole('switch', { name: `تشغيل ${name}` }).click(); await expect(page.locator('.portal-success')).toContainText('ظهرت للعملاء'); await expect(page.getByRole('switch', { name: `تشغيل ${name}` })).toBeChecked();
  console.assertClean();
});

test('staff see who uses the queue, and answer a complaint with the patient hidden until they say why', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  const world = fixture(), console = watchConsole(page), mine = world.clinics[testInfo.project.name === 'mobile' ? 'mobile' : 'desktop'];
  const check = async (step: string) => { await expectAccessible(page, testInfo, step); expect(await tooWide(page), step).toEqual([]); await page.screenshot({ path: testInfo.outputPath(`${step}.png`), fullPage: true }); };
  await page.goto(world.baseUrl + '/clinics'); await signIn(page, world.superAdmin.phone, world.password); await chooseRegion(page, world.clinics.region);
  const tabs = page.getByRole('navigation', { name: 'صفحات العيادات' });
  await tabs.getByRole('link', { name: 'استخدام العيادات' }).click(); await expect(page.locator('.topbar h1')).toHaveText('استخدام العيادات'); await expect(page.locator('.queue-notice')).toContainText(world.clinics.quiet); await expect(page.locator('.queue-notice')).not.toContainText(mine.doctorName); await check('20-usage');
  await tabs.getByRole('link', { name: /شكاوى/ }).click(); await expect(page.locator('.topbar h1')).toHaveText('شكاوى العيادات');
  await page.getByRole('button', { name: `تفاصيل ${mine.complaint}` }).click(); const panel = page.locator('.side-panel');
  await expect(panel).toContainText('واستنينا ساعة ونص'); await expect(panel).toContainText('الاستقبال سجّل إنه وصل'); await expect(panel).not.toContainText('مريض الشكوى'); await check('21-complaint');
  await panel.getByLabel('سبب فتح بيانات المريض').fill('هكلّمه أفهم اللي حصل'); await panel.getByRole('button', { name: /افتح البيانات/ }).click(); await expect(panel).toContainText('مريض الشكوى');
  await panel.getByRole('button', { name: 'رد على الشكوى' }).click(); await panel.getByLabel(/الرد/).fill('كلّمنا العيادة وهيرتبوا المواعيد.'); await check('22-answer'); await panel.getByRole('button', { name: 'ابعت الرد' }).click();
  await expect(page.locator('.portal-success')).toContainText('الرد وصل للمريض.'); await expect(page.getByRole('button', { name: `تفاصيل ${mine.complaint}` })).toHaveCount(0);
  await page.getByRole('button', { name: 'اترد عليها' }).click(); await page.getByRole('button', { name: `تفاصيل ${mine.complaint}` }).click(); await expect(panel).toContainText('كلّمنا العيادة وهيرتبوا المواعيد.'); await expect(panel).not.toContainText('مريض الشكوى');
  // Opening the name is in the audit log, with the words that were written.
  await openScreen(page, 'سجل المراجعة', 'سجل المراجعة'); await expect(page.locator('.audit-rows')).toContainText('فتح بيانات مريض في شكوى'); await expect(page.locator('.audit-rows')).toContainText('هكلّمه أفهم اللي حصل');
  console.assertClean();
});
