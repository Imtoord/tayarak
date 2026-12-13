import pw from '/tmp/tayarak/apps/admin/node_modules/@playwright/test/index.js';
const { chromium } = pw;
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ar-EG', recordVideo: { dir: '/tmp/rec/portal', size: { width: 1280, height: 900 } } });
const p = await ctx.newPage();
await p.goto('http://127.0.0.1:3000/merchant/pharmacy', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(2500);
const phone = p.locator('input[name=phone]');
if (await phone.count()) {
  await phone.fill('+201012854858');
  await p.locator('input[name=password]').fill('Tayarak-demo-b3e24917');
  await p.locator('form.login-card button.primary').click();
  await p.waitForTimeout(4500);
}
await p.waitForTimeout(1500);
// the customer's thread
const thread = p.getByRole('button', { name: /سارة أحمد/ });
if (await thread.count()) { await thread.first().click(); await p.waitForTimeout(1500); }
const inputs = p.locator('.edit-form input');
await inputs.nth(0).fill('أوجمنتين ١ جم');
await inputs.nth(1).fill('1');
await inputs.nth(2).fill('95');
await p.waitForTimeout(700);
await p.getByRole('button', { name: 'ضيف صنف' }).click();
await p.waitForTimeout(600);
const inputs2 = p.locator('.edit-form input');
await inputs2.nth(3).fill('فيفادول ٥٠٠');
await inputs2.nth(4).fill('2');
await inputs2.nth(5).fill('30');
await p.waitForTimeout(600);
const script = p.locator('input').last();
await script.fill('روشتة د. سمير');
await p.waitForTimeout(600);
await p.getByRole('button', { name: 'ارسل الفاتورة' }).click();
await p.waitForTimeout(3500);
await p.screenshot({ path: '/downloads/journey-portal-invoice.png' });
const code = await p.locator('text=/الكود [A-Z0-9]+/').first().textContent().catch(() => null);
console.log('CODE', code);
await ctx.close(); await b.close();
