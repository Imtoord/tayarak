import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// One palette for the apps and the portal (owner, 17 December 2026; docs/design/PALETTE.md).
const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
const dart = readFileSync(new URL('../../../packages/tayarak_api/lib/ui.dart', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
const portal = name => {
  const value = root.match(new RegExp(`\\n\\s*${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`))?.[1];
  assert.ok(value, `${name} in :root`);
  const hex = value.slice(1).toUpperCase();
  return hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
};
const app = name => {
  const value = dart.match(new RegExp(`\\b${name} = Color\\(0xFF([0-9A-Fa-f]{6})\\)`))?.[1];
  assert.ok(value, `${name} in ui.dart`);
  return value.toUpperCase();
};
const pairs = { '--brand': 'tayarakRed', '--brand-strong': 'tayarakDeepRed', '--red': 'tayarakDeepRed', '--red-soft': 'tayarakRedSoft', '--gold': 'tayarakGold',
  '--ink': 'tayarakInk', '--muted': 'tayarakMuted', '--surface': 'tayarakSurface', '--canvas': 'tayarakCanvas', '--border': 'tayarakLine', '--divider': 'tayarakDivider',
  '--field': 'tayarakField', '--tint': 'tayarakTint', '--focus': 'tayarakFocus', '--success-ink': 'successInk', '--success-soft': 'successSoft', '--success-border': 'successBorder',
  '--warning-ink': 'warningInk', '--warning-soft': 'warningSoft', '--warning-border': 'warningBorder', '--info-ink': 'infoInk', '--info-soft': 'infoSoft', '--info-border': 'infoBorder',
  '--error-ink': 'errorInk', '--red-strong': 'errorInk', '--error-border': 'errorBorder' };

test('the portal and the apps use the same palette', () => {
  for (const [variable, name] of Object.entries(pairs)) assert.equal(portal(variable), app(name), `${variable} = ${name}`);
});

test('the portal and the apps use one font, Cairo', () => {
  const files = ['../public/fonts/Cairo.ttf', '../../customer/assets/Cairo.ttf', '../../rider/assets/Cairo.ttf'].map(path => readFileSync(new URL(path, import.meta.url)));
  for (const file of files.slice(1)) assert.ok(file.equals(files[0]), 'the same Cairo file');
  assert.match(dart, /fontFamily: 'Cairo'/);
  assert.doesNotMatch(css.replace(/Cairo, Tahoma, sans-serif/g, ''), /font(-family)?:[^;]*\b(Arial|Roboto|Helvetica)\b/);
});
