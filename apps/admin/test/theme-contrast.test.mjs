import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The colours of both themes in globals.css, checked against WCAG 2.2 AA: 4.5:1 for text, 3:1 for focus rings, field
// borders and chart marks (1.4.3, 1.4.11).
const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
const block = selector => {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `${selector} is in globals.css`);
  return Object.fromEntries([...css.slice(start, css.indexOf('}', start)).matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,6})\b/g)].map(m => [m[1], m[2]]));
};
const light = block(':root');
const dark = { ...light, ...block(':root[data-theme=dark]') };
const system = { ...light, ...block('  :root[data-theme=system]') };
const channel = value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = hex => { const h = hex.slice(1).length === 3 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1); const [r, g, b] = [0, 2, 4].map(i => channel(parseInt(h.slice(i, i + 2), 16))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const text = [['ink', 'surface'], ['ink', 'canvas'], ['muted', 'surface'], ['muted', 'canvas'], ['muted', 'tint'], ['red', 'surface'], ['red', 'canvas'], ['red-strong', 'surface'], ['red-strong', 'red-soft'],
  ['error-ink', 'red-soft'], ['warning-ink', 'warning-soft'], ['success-ink', 'success-soft'], ['info-ink', 'info-soft'], ['info-ink', 'surface'], ['ink', 'tint'], ['ink', 'bubble'], ['ink', 'staff-bubble'], ['ink', 'quote'], ['ink', 'red-soft'], ['on-brand', 'brand'], ['on-brand', 'brand-strong']];
const marks = [['focus', 'surface'], ['focus', 'canvas'], ['field', 'surface'], ['red', 'surface'], ['info-ink', 'surface']];

for (const [name, theme] of [['light', light], ['dark', dark], ['dark (device)', system]]) {
  test(`${name} theme: text is AA (4.5:1) and controls 3:1`, () => {
    for (const [fg, bg] of text) assert.ok(ratio(theme[fg], theme[bg]) >= 4.5, `${name}: --${fg} on --${bg} is ${ratio(theme[fg], theme[bg]).toFixed(2)}:1`);
    for (const [fg, bg] of marks) assert.ok(ratio(theme[fg], theme[bg]) >= 3, `${name}: --${fg} on --${bg} is ${ratio(theme[fg], theme[bg]).toFixed(2)}:1`);
  });
}
// The primary Tarek locked on 13 Dec 2026 (portal-design-v3): #B91632, not the #C01832 of the design sheets and not
// the #E60012 the portal painted before. Every pair above is checked against it.
test('the brand red is #B91632 in both themes, and the device theme matches the chosen dark theme', () => {
  assert.equal(light.brand.toLowerCase(), '#b91632'); assert.equal(dark.brand.toLowerCase(), '#b91632');
  assert.deepEqual(system, dark);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\s*:root\[data-theme=system\]/);
});
