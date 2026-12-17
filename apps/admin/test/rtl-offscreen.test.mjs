import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// QA 2026-12-17: the join form's hidden trap field sat at left: -9999px; in a right-to-left page that adds a
// horizontal scrollbar. Hide things in place (opacity, clip-path), never by pushing them far off one side.
const files = dir => readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /\.(tsx|ts|mjs|css)$/.test(name) ? [path] : []; });
test('no element is hidden by a large negative left/right offset', () => {
  const hits = files(new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
    .flatMap(path => readFileSync(path, 'utf8').split('\n').map((line, i) => [path, i + 1, line]))
    .filter(([, , line]) => /\b(left|right)\s*:\s*['"]?-\s*\d{3,}/.test(line));
  assert.deepEqual(hits.map(([path, line]) => `${path}:${line}`), []);
});
