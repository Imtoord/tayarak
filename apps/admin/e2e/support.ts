import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { deflateSync, crc32 } from 'node:zlib';
import { expect, type Locator, type Page, test as base, type TestInfo } from '@playwright/test';
import { fixtureFile } from './global-setup';

export type Fixture = {
  baseUrl: string; run: string; password: string; region: { id: string; name: string }; vendor: string; branch: string; product: string;
  superAdmin: { phone: string; name: string }; staff: Record<'support' | 'finance' | 'twoStep', { phone: string; name: string }>; merchant: { phone: string; name: string }; orders: Record<'desktop' | 'mobile', { id: string; code: string }>;
  /** For each browser: a pharmacy's message, in a chat without an order, that waits for the staff's decision. */
  reports: Record<'desktop' | 'mobile', { id: string; shop: string; branch: string; body: string; reason: string }>;
  live: { regionId: string; merchant: { phone: string; name: string }; open: Record<'desktop' | 'mobile', { id: string; code: string }>; stuck: Record<'desktop' | 'mobile', { id: string; code: string }> };
  /** A region with its accountant, and for each browser a shop at 10 % that owes 50 pounds. */
  commission: { regionId: string; accountant: { phone: string; name: string } } & Record<'desktop' | 'mobile', { vendor: string; merchant: { phone: string; name: string } }>;
  /** For each browser: a shop with one question from a customer, in a region where shop chat is open. */
  chats: Record<'desktop' | 'mobile', { phone: string; name: string; customer: string }>;
  /** For each browser: a clinic that works all day, its doctor and its desk, with a day in progress and a complaint about yesterday. `quiet` never used its queue. */
  clinics: { region: string; quiet: string } & Record<'desktop' | 'mobile', { name: string; doctorName: string; doctor: string; reception: string; family: string; ahead: string; complaint: string; newDoctor: string; newStaff: string; busy: { doctor: string; reception: string; weekday: number } }>;
  /** For each browser: a pharmacy with a prescription to answer and an ordered invoice to prepare. */
  prescriptions: Record<'desktop' | 'mobile', { phone: string; name: string; customer: string; ordered: string }>;
  /** A region with a boundary (28.0–28.2 north, 30.65–30.85 east), and a new shop without products for each browser. */
  shops: { region: { id: string; name: string } } & Record<'desktop' | 'mobile', { phone: string; name: string; vendor: string; branch: string }>;
};
export const fixture = (): Fixture => JSON.parse(readFileSync(fixtureFile, 'utf8')) as Fixture;

/** A picture of one colour, as a camera would hand it over. */
export function picture(name: string, [r, g, b]: [number, number, number], width = 400, height = 300) {
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const buffer = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(line)))), chunk('IEND', Buffer.alloc(0))]);
  return { name: `${name}.png`, mimeType: 'image/png', buffer };
}
/** The street map with empty streets: tiles, labels and icons are answered here, so the map runs and nothing leaves the machine. */
export const test = base.extend<{ map: void }>({ map: [async ({ context }, use) => {
  await context.route('**/api/map/**', route => { const path = new URL(route.request().url()).pathname;
    return path.endsWith('.json') ? route.fulfill({ json: {} }) : path.endsWith('.png') ? route.fulfill({ contentType: 'image/png', body: picture('icons', [0, 0, 0], 1, 1).buffer }) : route.fulfill({ contentType: 'application/x-protobuf', body: '' }); });
  await use();
}, { auto: true }] });

/** The browser asks for /api/* and the API answers some of them with an expected refusal (a switched-off sandbox
 * feature is 404/503, a wrong password is 401). Chrome logs each as "Failed to load resource"; those are not
 * script errors. Anything else written to the console as an error, and any uncaught exception, fails the test. */
const expectedRefusal = /^Failed to load resource: the server responded with a status of (401|403|404|409|503)\b/;
/** [also]: another status this journey asks for on purpose. */
export function watchConsole(page: Page, also?: number) {
  const problems: string[] = [], wanted = `Failed to load resource: the server responded with a status of ${also} `;
  page.on('console', message => { if (message.type() === 'error' && !expectedRefusal.test(message.text()) && !message.text().startsWith(wanted)) problems.push(`console: ${message.text()}`); });
  page.on('pageerror', error => problems.push(`page error: ${error.message}`));
  return { assertClean: () => expect(problems, 'browser console errors').toEqual([]) };
}

/** Nothing is wider than the screen, and no button of the page lies outside it (a table or a row of tabs may scroll by itself). */
export const tooWide = (page: Page) => page.evaluate(() => {
  const width = document.documentElement.clientWidth, over = document.documentElement.scrollWidth - width, out: string[] = over > 1 ? [`page is ${over} px too wide`] : [];
  const scrolls = (element: Element | null): boolean => !!element && element !== document.body && (['auto', 'scroll'].includes(getComputedStyle(element).overflowX) || scrolls(element.parentElement));
  for (const button of document.querySelectorAll('.portal button, .portal a, .portal input')) { const box = button.getBoundingClientRect(); if (box.width > 1 && box.height > 1 && getComputedStyle(button).visibility !== 'hidden' && (box.left < -1 || box.right > width + 1) && !button.matches('.skip-link') && !scrolls(button.parentElement)) out.push(`outside: ${(button.textContent || button.getAttribute('aria-label') || button.getAttribute('name') || '').trim().slice(0, 40)}`); }
  return out.slice(0, 4);
});

/** Words broken in their middle, with every folded part of the screen opened first. A code or an address longer than 20 letters may break. */
export const brokenWords = (page: Page) => page.evaluate(() => {
  document.querySelectorAll('details').forEach(part => { part.open = true; });
  const out = new Set<string>(), texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = texts.nextNode() as Text | null; text; text = texts.nextNode() as Text | null) for (const word of text.data.matchAll(/[\p{L}\p{M}\p{N}]{2,}/gu)) {
    if (word[0].length > 20) continue;
    const range = document.createRange();
    range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length);
    const middles = [...range.getClientRects()].filter(box => box.width > 0 && box.height > 0).map(box => box.top + box.height / 2);
    if (middles.length > 1 && Math.max(...middles) - Math.min(...middles) > 8) out.add(`broken: ${word[0]}`);
  }
  return [...out].slice(0, 4);
});

/** WCAG 2.x A/AA checks by axe-core on what is on screen now, and nothing wider than the screen. */
export async function expectAccessible(page: Page, testInfo: TestInfo, label: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `sideways scroll on ${label}`).toBeLessThanOrEqual(0);
  // Colours are read where they come to rest, not halfway between light and dark. One in a hidden part never ends, so a second is the most.
  await page.evaluate(() => Promise.race([new Promise(done => setTimeout(done, 1000)), Promise.all(document.getAnimations().filter(one => one instanceof CSSTransition).map(one => one.finished.catch(() => null)))]));
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = result.violations.map(v => `${v.id} (${v.impact}): ${v.nodes.length} × ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`);
  if (summary.length) await testInfo.attach(`axe-${label}`, { body: JSON.stringify(result.violations, null, 2), contentType: 'application/json' });
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

/** The service takes ten sign-ins a minute from one address, and the journeys share it: the tenth in a minute waits here. */
async function paceSignIns() {
  const file = resolve(dirname(fixtureFile), 'sign-ins.json'), recent = () => { try { return (JSON.parse(readFileSync(file, 'utf8')) as number[]).filter(at => Date.now() - at < 61_000); } catch { return []; } };
  const times = recent(), wait = times.length < 9 ? 0 : 61_000 - (Date.now() - times[times.length - 9]);
  if (wait > 0) { const info = test.info(); info.setTimeout(info.timeout + wait); await new Promise(done => setTimeout(done, wait)); }
  writeFileSync(file, JSON.stringify([...recent(), Date.now()]));
}
export async function signIn(page: Page, phone: string, password: string) {
  const form = page.locator('form.login-card');
  await expect(form.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await form.getByLabel('رقم الموبايل').fill(phone);
  await form.getByLabel('كلمة المرور').fill(password);
  await paceSignIns();
  await form.getByRole('button', { name: 'تسجيل الدخول' }).click();
}

/** On a phone the whole menu and sign-out are in the «المزيد» sheet of the bottom bar (design v5). */
export async function openMenu(page: Page) {
  const toggle = page.locator('.quick-nav .menu-toggle');
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}

/** The language and theme switches: at the foot of the menu, or in the «المزيد» sheet on a phone. */
export async function preferences(page: Page) {
  await openMenu(page);
  return page.locator('.sidebar-user .preferences').filter({ visible: true });
}
export async function closeMenu(page: Page) {
  // The sheet is a modal dialog: Escape closes it, as it does for a person. Its button says so a moment later, and openMenu reads that.
  if (await page.locator('dialog.more-sheet[open]').count()) { await page.keyboard.press('Escape'); await expect(page.locator('.quick-nav .menu-toggle')).toHaveAttribute('aria-expanded', 'false'); }
}

/**
 * The session lives in memory only (a reload signs out), so screens are opened from the sidebar, as people do. A screen
 * that the menu groups under another (design v5) is written «parent › child»: the parent from the menu, then its tab.
 */
export async function openScreen(page: Page, label: string, title: string) {
  const [main, tab] = label.split(' › ');
  await openMenu(page);
  const link = page.getByRole('navigation', { name: 'أقسام البوابة' }).filter({ visible: true }).getByRole('link', { name: main, exact: true });
  await link.click();
  // The address changes a moment after the press, and closes the menu when it does: wait for it before the menu is opened again.
  if (tab) { const part = page.locator('nav.sub-nav').getByRole('link', { name: tab, exact: true }); await part.click(); await expect(part).toHaveAttribute('aria-current', 'page'); }
  await expect(page.locator('.topbar h1')).toHaveText(title);
  await openMenu(page);
  await expect(link).toHaveAttribute('aria-current', tab ? 'true' : 'page');
  // Leave the screen as a person reads it, with the menu closed again.
  await closeMenu(page);
}

export async function signOut(page: Page) {
  await openMenu(page);
  await page.locator('.sidebar-user').filter({ visible: true }).getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page.locator('form.login-card').getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'أقسام البوابة' })).toHaveCount(0);
}

/** Chooses [value] in the portal's drop-down (select.tsx): it is a combobox with a listbox, not a native <select>. */
export async function pick(page: Page, combobox: Locator, value: string) {
  await combobox.click();
  await page.locator(`[role=listbox] [role=option][data-value="${value}"]`).click();
}

/** A super admin covers every region, so region-scoped screens first ask which one. */
export async function chooseRegion(page: Page, regionId: string) {
  await pick(page, page.getByRole('combobox', { name: 'المنطقة' }), regionId);
  await expect(page.getByRole('heading', { name: 'اختار المنطقة الأول' })).toHaveCount(0);
}
