import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { hasEnglish, translate } from '../src/l10n/l10n.mjs';
import { catalogCsv, catalogRows, parseCsv, piastersOf, rowProblems } from '../src/app/catalog-csv.mjs';

test('parses quoted cells, doubled quotes, commas and line breaks inside quotes, and a BOM', () => {
  assert.deepEqual(parseCsv('﻿a,"b,c","say ""hi"""\r\n"multi\nline",2,\n'), [['a', 'b,c', 'say "hi"'], ['multi\nline', '2', '']]);
  assert.throws(() => parseCsv('"open'));
});
test('reads pounds into whole piasters from the text, also with Arabic digits', () => {
  assert.equal(piastersOf('12'), 1200); assert.equal(piastersOf('12.5'), 1250); assert.equal(piastersOf('١٢٫٠٥'), 1205); assert.equal(piastersOf('0.1'), 10);
  assert.ok(Number.isNaN(piastersOf('12.345'))); assert.ok(Number.isNaN(piastersOf('-3'))); assert.ok(Number.isNaN(piastersOf('abc')));
});
test('maps Arabic or English headers in any order, and round-trips the export', () => {
  const rows = catalogRows('الكمية,اسم المنتج,السعر بالجنيه,القسم\n5,لبن,25.50,ألبان\n');
  assert.deepEqual(rows, [{ stockQuantity: '5', name: 'لبن', section: 'ألبان', pricePiasters: 2550 }]);
  const file = catalogCsv({ rows: [{ id: 'p1', name: '=HYPERLINK("x")', section: null, description: 'طازة', pricePiasters: 1999, stockQuantity: 3, isAvailable: false }] });
  assert.ok(file.startsWith('﻿'));
  const back = catalogRows(file);
  assert.deepEqual(back, [{ id: 'p1', name: '=HYPERLINK("x")', section: '', description: 'طازة', stockQuantity: '3', isAvailable: 'لا', pricePiasters: 1999 }]);
});
test('reads a quantity in Arabic digits and the TRUE that an English Excel writes', () => {
  assert.deepEqual(catalogRows('name,stockQuantity,isAvailable\nلبن,١٢,TRUE\nعيش,۳,False\nجبنة,,\n'), [{ name: 'لبن', stockQuantity: '12', isAvailable: 'true' }, { name: 'عيش', stockQuantity: '3', isAvailable: 'false' }, { name: 'جبنة', stockQuantity: '', isAvailable: '' }]);
});
test('a file without a name or id column is told a column name that works, in both languages', () => {
  assert.throws(() => catalogRows('foo\nx\n'), error => {
    for (const [text, quoted] of [[error.message, /«([^»]+)»/g], [translate('en', error.message), /“([^”]+)”/g]]) {
      const names = [...text.matchAll(quoted)].map(match => match[1]);
      assert.equal(names.length, 2, text); for (const name of names) assert.equal(catalogRows(`${name}\nx\n`).length, 1, name);
    }
    return true;
  });
});
test('says in Egyptian Arabic why a file cannot be read and why the service refused a row', () => {
  const arabic = text => /[؀-ۿ]/.test(text) && !/[a-z]{3}/i.test(text) && hasEnglish(text);
  for (const file of ['', 'foo,bar\n1,2\n', '"open', `الاسم,اسم المنتج\n${'1,لبن\n'.repeat(501)}`]) assert.throws(() => catalogRows(file), error => arabic(error.message), file.slice(0, 20));
  assert.deepEqual(rowProblems({ line: 3, problems: ['same name as line 1'], reasons: [{ code: 'SAME_NAME', line: 1 }] }), ['نفس اسم المنتج في سطر 2.'], 'the same line numbers as the list: the first one is the header');
  assert.deepEqual(rowProblems({ line: 1, problems: ['x'], reasons: [{ code: 'TOO_LONG', field: 'section', max: 60 }] }), ['«القسم» أطول من 60 حرف.']);
  // Every code the service can send (catalog-import.ts), so a new one cannot reach a shop without its words.
  const source = readFileSync(new URL('../../api/src/commerce/catalog-import.ts', import.meta.url), 'utf8'), codes = [...new Set([...source.matchAll(/code: '([A-Z_]+)'/g)].map(match => match[1]))];
  assert.ok(codes.length >= 11);
  const said = codes.map(code => rowProblems({ line: 2, problems: ['english'], reasons: [{ code, field: 'pricePiasters', max: 9, line: 1 }] })[0]);
  assert.ok(said.every(arabic), said.join('\n')); assert.equal(new Set(said).size, codes.length, 'each has its own words');
  // A newer service's unknown reason still says that the row needs a look, never English.
  for (const refused of [{ line: 1, problems: ['new rule'], reasons: [{ code: 'NEW_RULE' }] }, { line: 1, problems: ['new rule'] }]) assert.deepEqual(rowProblems(refused), ['راجع السطر ده.']);
});
