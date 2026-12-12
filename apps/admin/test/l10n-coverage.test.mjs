import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parts } from '../src/l10n/en/index.mjs';
import { scan } from './l10n-scan.mjs';

test('every Arabic text in the portal has English and is shown through t()', () => {
  const problems = scan();
  assert.deepEqual(problems.map(p => `${p.file}:${p.line} ${p.kind}: ${p.text}`), []);
});
test('the English is English, keeps every placeholder and no two areas disagree', () => {
  const seen = new Map(), names = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  for (const [area, texts] of Object.entries(parts)) for (const [key, value] of Object.entries(texts)) {
    assert.ok(/[\u0600-\u06FF]/.test(key), `${area}: key without Arabic: ${key}`);
    assert.ok(typeof value === 'string' && value.trim(), `${area}: empty English for ${key}`);
    assert.ok(!/[\u0600-\u06FF]/.test(value), `${area}: Arabic left in the English of ${key}`);
    assert.equal(names(value), names(key), `${area}: placeholders differ for ${key}`);
    if (seen.has(key)) assert.equal(value, seen.get(key).value, `${area} and ${seen.get(key).area} disagree on ${key}`);
    seen.set(key, { area, value });
  }
});
