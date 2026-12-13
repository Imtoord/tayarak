import pw from '/tmp/tayarak/apps/admin/node_modules/@playwright/test/index.js';
const { chromium } = pw;
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 420, height: 900 }, deviceScaleFactor: 2, locale: 'ar-EG' });
await p.goto('http://127.0.0.1:8100', { waitUntil: 'load' });
await p.waitForTimeout(10000);
await p.mouse.click(41, 872);
await p.waitForTimeout(2500);
await p.mouse.click(210, 190);
await p.waitForTimeout(600);
await p.keyboard.type('+201016099382', { delay: 30 });
await p.waitForTimeout(600);
await p.mouse.click(210, 250);
await p.waitForTimeout(600);
await p.keyboard.type('Tayarak-demo-5e9b80ca', { delay: 30 });
await p.waitForTimeout(600);
await p.mouse.click(210, 313);
await p.waitForTimeout(9000);
await p.screenshot({ path: '/downloads/customer-after-signin.png' });
await p.mouse.click(170, 208); // المحلات والسلة
await p.waitForTimeout(7000);
await p.mouse.click(210, 867); // عرض السلة
await p.waitForTimeout(7000);
await p.screenshot({ path: '/downloads/customer-basket-mixed.png' });
console.log('ok');
await b.close();
