import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogCsv, catalogRows, parseCsv, piastersOf } from '../src/app/catalog-csv.mjs';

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
  assert.throws(() => catalogRows('foo,bar\n1,2\n'), /name or id/);
});
