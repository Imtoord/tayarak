import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The menu lists its screens twice: once with their roles, once in sections. A screen left out of the sections would
// disappear from the portal without any error.
const source = readFileSync(new URL('../src/app/session-gate.tsx', import.meta.url), 'utf8');
const part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
const screens = [...part('const screens = [', '];').matchAll(/href: '([^']+)'/g)].map(m => m[1]);
const listed = [...part('const sections = [', '\n];').matchAll(/'(\/[^']*)'/g)].map(m => m[1]);
const quick = [...part('const quick:', 'const portalRoles').matchAll(/'(\/[^']*)'/g)].map(m => m[1]);

test('every portal screen is in exactly one section of the menu', () => {
  assert.ok(screens.length > 30);
  assert.deepEqual([...listed].sort(), [...screens].sort());
});
test('the quick links of a phone are screens of the menu', () => {
  assert.ok(quick.length >= 16);
  for (const href of quick) assert.ok(screens.includes(href), href);
});
