import { createHmac } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { brokenWords, chooseRegion, fixture, signIn, signOut, test, tooWide, watchConsole } from './support';

// What the first file leaves out: staff of one role, two-step sign-in, narrow screens and large text, and the keyboard
// alone. The sizes are set here, so one browser project runs them.
test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'sets its own screen sizes'); });

const paths = (page: Page, links: string) => page.locator(links).evaluateAll(rows => [...new Set(rows.map(a => (a as HTMLAnchorElement).pathname))]);
/** Opens every screen of the menu, and the tabs of each, the way a person does: the session is lost by a reload. */
async function walk(page: Page, visit: (path: string) => Promise<void>) {
  const seen: string[] = [];
  // The badge says whether real cash is on, and with it the menu's money link is the real one: the menu is complete now.
  // A clinic's own account has no badge: its menu is complete once the queue is in it.
  if (await page.locator('.brand', { hasText: /للعيادات|for clinics/ }).count()) await expect(page.locator('.sidebar a[href="/clinic"]')).toBeAttached(); else await expect(page.locator('.topbar .notice')).toBeVisible();
  const open = async (links: string, path: string) => {
    // The link itself is asked to open, so the walk is the same with the menu beside the page and behind «المزيد».
    await page.locator(`${links}[href="${path}"]`).first().evaluate(a => (a as HTMLElement).click());
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await expect(page.locator('.topbar h1')).toBeVisible();
    await expect(page.locator('.skeletons')).toHaveCount(0);
    seen.push(path); await visit(path);
  };
  for (const path of await paths(page, '.sidebar a.nav-link')) {
    await open('.sidebar a.nav-link', path);
    for (const tab of await paths(page, 'nav.sub-nav a')) if (!seen.includes(tab)) await open('nav.sub-nav a', tab);
  }
  return seen;
}

for (const [role, own, other, data] of [
  ['support', ['/support', '/support/chats', '/support/reports', '/recovery', '/support/reviews', '/join-requests', '/anything', '/parcels', '/rides', '/account'], '/accounts', /\/api\/admin\/accounts/],
  ['finance', ['/commission', '/finance', '/finance/payments', '/finance/live', '/finance/settlements', '/finance/sales', '/account'], '/support', /\/api\/support\//],
] as const) test(`${role} staff: another role's address opens their own first screen, and no screen of their menu is refused`, async ({ page }) => {
  const world = fixture(), console = watchConsole(page), refused: string[] = [], asked: string[] = [];
  page.on('response', answer => { const { pathname } = new URL(answer.url()); if (!pathname.startsWith('/api/')) return; asked.push(pathname); if (answer.status() === 403 || (answer.status() >= 500 && answer.status() !== 503)) refused.push(`${answer.status()} ${pathname} on ${new URL(page.url()).pathname}`); });
  await page.goto(world.baseUrl + other);
  await signIn(page, world.staff[role].phone, world.password);
  await expect(page.locator('.sidebar-user').first()).toContainText(world.staff[role].name);
  await expect.poll(() => new URL(page.url()).pathname).not.toBe(other);
  expect(asked.filter(path => data.test(path)), 'the other screen asked for nothing').toEqual([]);
  const seen = await walk(page, async () => {});
  expect(seen).toEqual(expect.arrayContaining([...own]));
  expect(refused).toEqual([]);
  console.assertClean();
});

/** The code an authenticator app shows: RFC 6238, SHA-1, 30 seconds. */
function appCode(secret: string, step: number) {
  const bits = [...secret].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''), key = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
test('two-step sign-in: set up, then an app code or an emergency code opens the portal, each one once', async ({ page }) => {
  const world = fixture(), console = watchConsole(page, 400), person = world.staff.twoStep, form = page.locator('form.login-card'), inside = page.locator('.sidebar-user').first();
  const second = async (code: string) => { await expect(form.getByRole('heading', { name: 'الخطوة التانية' })).toBeVisible(); await form.getByLabel('الكود').fill(code); await form.getByRole('button', { name: 'دخول', exact: true }).click(); };
  await page.goto(world.baseUrl + '/account');
  await signIn(page, person.phone, world.password);
  const setup = page.locator('section.panel').filter({ has: page.getByRole('heading', { name: 'الدخول بخطوتين' }) });
  await setup.getByLabel('كلمة المرور').fill(world.password);
  await setup.getByRole('button', { name: 'ابدأ التفعيل' }).click();
  const secret = (await setup.locator('code.secret').innerText()).replace(/\s/g, ''), step = Math.floor(Date.now() / 30_000);
  await setup.getByLabel('الكود اللي ظهر في التطبيق').fill(appCode(secret, step));
  await setup.getByRole('button', { name: 'تفعيل', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'احفظ أكواد الطوارئ دلوقتي' })).toBeVisible();
  const emergency = await page.locator('.recovery-codes code').allInnerTexts();
  expect(emergency.length).toBeGreaterThan(4);
  await expect(page.getByRole('button', { name: 'تمام' })).toBeDisabled();
  await page.getByLabel('حفظتها في مكان آمن غير الموبايل ده.').check();
  await page.getByRole('button', { name: 'تمام' }).click();
  await expect(page.getByRole('heading', { name: 'الدخول بخطوتين شغال' })).toBeVisible();
  await signOut(page);

  await signIn(page, person.phone, world.password);
  await second(appCode(secret, step)); // the code of the set-up is used
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'أقسام البوابة' })).toHaveCount(0);
  await second(appCode(secret, step + 1)); // one step of clock difference is allowed
  await expect(inside).toContainText(person.name);
  await signOut(page);

  await signIn(page, person.phone, world.password);
  await second(emergency[0]);
  await expect(inside).toContainText(person.name);
  await signOut(page);
  await signIn(page, person.phone, world.password);
  await second(emergency[0]);
  await expect(form.getByRole('alert')).toBeVisible();
  console.assertClean();
});

for (const [who, first, least] of [['superAdmin', '/overview', 30], ['merchant', '/merchant', 8], ['doctor', '/clinic', 2]] as const) test(`${who}: every screen fits 320 px in both languages, and text at 200%`, async ({ page }) => {
  test.setTimeout(240_000);
  const world = fixture(), console = watchConsole(page), problems: string[] = [];
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(world.baseUrl + first);
  await signIn(page, who === 'doctor' ? world.clinics.desktop.doctor : world[who].phone, world.password);
  await expect(page.locator('.topbar h1')).toBeVisible();
  // The region stays chosen from screen to screen, so each one shows its own content and not the question which region.
  if (who === 'superAdmin') await chooseRegion(page, world.region.id);
  const round = async (label: string) => { const seen = await walk(page, async path => { for (const what of [...await brokenWords(page), ...await tooWide(page)]) problems.push(`${label} ${path}: ${what}`); }); expect(seen.length, label).toBeGreaterThanOrEqual(least); };
  await round('Arabic, 320');
  const language = (name: RegExp) => page.locator('.sidebar .preferences').getByRole('button', { name, includeHidden: true }).evaluate(button => (button as HTMLElement).click());
  await language(/English/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await round('English, 320');
  await language(/العربية/);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await round('Arabic, 1280, text 200%');
  expect(problems).toEqual([]);
  console.assertClean();
});

test('the keyboard alone opens and closes the menu and the bell and chooses a region, and focus comes back', async ({ page }) => {
  const world = fixture(), console = watchConsole(page), focused = () => page.evaluate(() => document.activeElement?.className ?? '');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(world.baseUrl + '/overview');
  await expect(page.locator('form.login-card').getByRole('button', { name: 'تسجيل الدخول' })).toBeEnabled(); // the page is ready, so Enter sends the form
  await page.locator('form.login-card').getByLabel('رقم الموبايل').focus();
  await page.keyboard.type(world.superAdmin.phone); await page.keyboard.press('Tab'); await page.keyboard.type(world.password); await page.keyboard.press('Enter');
  await expect(page.locator('.topbar h1')).toHaveText('نظرة عامة');
  await page.locator('.quick-nav .menu-toggle').focus(); await page.keyboard.press('Enter');
  const sheet = page.locator('dialog.more-sheet[open]');
  await expect(sheet).toBeVisible();
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('dialog.more-sheet') || document.activeElement === document.body), 'focus stays in the open menu').toBe(true); }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await focused()).toContain('menu-toggle');
  const region = page.getByRole('combobox', { name: 'المنطقة' });
  await region.focus(); await page.keyboard.press('Enter');
  await expect(region).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(region).toHaveAttribute('aria-expanded', 'false'); await expect(region).toBeFocused();
  await page.keyboard.press('Enter');
  // Playwright presses only the keys of an English keyboard; an Arabic one sends the same event with its own letter.
  for (const key of world.region.name) await region.dispatchEvent('keydown', { key, bubbles: true, cancelable: true });
  await expect(region).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(region).toBeFocused(); await expect(region).toContainText(world.region.name);
  await expect(page.getByRole('heading', { level: 2, name: 'المنطقة دلوقتي' })).toBeVisible();
  // More waits than the bell has room for: it is read out as it is drawn.
  await page.route('**/api/admin/inbox', route => route.fulfill({ json: { items: [{ key: 'supportOpen', count: 120, href: '/support', latest: null }], total: 120 } }));
  const bell = page.locator('.inbox-button');
  await bell.focus(); await page.keyboard.press('Enter');
  await expect(bell).toHaveAttribute('aria-expanded', 'true');
  await expect(bell.locator('.inbox-count')).toHaveText('99+');
  await expect(bell).toHaveAccessibleName(/99\+/);
  await page.keyboard.press('Escape');
  await expect(bell).toHaveAttribute('aria-expanded', 'false'); await expect(bell).toBeFocused();
  console.assertClean();
});
