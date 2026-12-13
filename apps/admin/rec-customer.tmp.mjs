import pw from '/tmp/tayarak/apps/admin/node_modules/@playwright/test/index.js';
const { chromium } = pw;
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, deviceScaleFactor: 2, locale: 'ar-EG', recordVideo: { dir: '/tmp/rec/customer', size: { width: 420, height: 900 } } });
const p = await ctx.newPage();
await p.goto('http://127.0.0.1:8100', { waitUntil: 'load' });
await p.waitForTimeout(9000);
await p.mouse.click(41, 872);
await p.waitForTimeout(2200);
await p.mouse.click(210, 190);
await p.waitForTimeout(500);
await p.keyboard.type('+201036205555', { delay: 25 });
await p.mouse.click(210, 250);
await p.waitForTimeout(400);
await p.keyboard.type('Tayarak-demo-be9a9d03', { delay: 25 });
await p.mouse.click(210, 313);
await p.waitForTimeout(7000);
await p.mouse.click(170, 208); // المحلات والسلة
await p.waitForTimeout(6000);
await p.mouse.click(210, 867); // عرض السلة
await p.waitForTimeout(5000);
await p.screenshot({ path: '/downloads/journey-1-basket-before.png' });
await p.mouse.click(210, 374); // عندك كود من صيدلية؟
await p.waitForTimeout(3000);
await p.keyboard.type('DKAGQY', { delay: 120 });
await p.waitForTimeout(1200);
await p.screenshot({ path: '/downloads/journey-2-code-typed.png' });
await p.keyboard.press('Enter');
await p.waitForTimeout(4500);
await p.screenshot({ path: '/downloads/journey-3-code-added.png' });
await p.mouse.click(210, 236);
await p.waitForTimeout(4000);
await p.screenshot({ path: '/downloads/journey-4-basket-after.png' });
console.log('done');
await ctx.close(); await b.close();
