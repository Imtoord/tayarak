import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryBody, featureBody, parseCategories, parseFeatured, sectionList } from '../src/app/home-rows.mjs';

// The end typed in the form is Cairo's wherever the computer is.
process.env.TZ = 'America/New_York';

const arabic = error => error.status === 400 && /[؀-ۿ]/.test(error.message);

test('reads shop sections typed one per line or with commas, without empties or repeats', () => {
  assert.deepEqual(sectionList('مشروبات\n المشروبات ،عصائر, مشروبات\n\n'), ['مشروبات', 'المشروبات', 'عصائر']);
  for (const bad of ['', ' \n ,', Array.from({ length: 21 }, (_, i) => `قسم ${i}`).join('\n'), 'x'.repeat(61)]) assert.throws(() => sectionList(bad), arabic);
});

test('checks a category the way the service does, in Egyptian Arabic', () => {
  assert.deepEqual(categoryBody({ nameAr: ' مشروبات ', nameEn: ' Drinks ', sections: 'مشروبات', sortOrder: '2' }), { nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['مشروبات'], sortOrder: 2 });
  assert.equal(categoryBody({ nameAr: 'ألبان', nameEn: 'Dairy', sections: 'ألبان' }).sortOrder, 0);
  for (const values of [{ nameAr: 'م', nameEn: 'Drinks', sections: 'x' }, { nameAr: 'مشروبات', nameEn: 'D', sections: 'x' }, { nameAr: 'x'.repeat(31), nameEn: 'Drinks', sections: 'x' },
    { nameAr: 'مشروبات', nameEn: 'Drinks', sections: '' }, { nameAr: 'مشروبات', nameEn: 'Drinks', sections: 'x', sortOrder: '100' }, { nameAr: 'مشروبات', nameEn: 'Drinks', sections: 'x', sortOrder: '1.5' }]) assert.throws(() => categoryBody(values), arabic);
});

test('features a shop with an order and an end that has not passed', () => {
  const now = new Date('2030-01-01T00:00:00Z');
  assert.deepEqual(featureBody({ branchId: 'b1', sortOrder: '3', endsAt: '' }, now), { branchId: 'b1', sortOrder: 3 });
  assert.equal(featureBody({ branchId: 'b1', endsAt: '2030-02-01T10:00' }, now).endsAt, '2030-02-01T08:00:00.000Z', '10:00 in Cairo');
  for (const values of [{}, { branchId: 'b1', endsAt: '2029-12-01T00:00' }, { branchId: 'b1', sortOrder: '-1' }, { branchId: 'b1', endsAt: 'soon' }]) assert.throws(() => featureBody(values, now), arabic);
  assert.throws(() => featureBody({ branchId: '../x' }, now), error => error.status === 502);
});

test('reads the staff lists and refuses broken answers', () => {
  const category = { id: 'k1', nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['مشروبات'], sortOrder: 0, version: 1, products: 3, createdAt: '2026-12-12T00:00:00.000Z' };
  const section = { form: 'مشروبات', example: 'مشروبات', products: 3, categoryId: 'k1' };
  assert.equal(parseCategories({ categories: [category], sections: [section, { ...section, form: 'الban', categoryId: null }] }).sections.length, 2);
  for (const broken of [null, [], { categories: [] }, { categories: [{ ...category, id: '../x' }], sections: [] }, { categories: [{ ...category, products: -1 }], sections: [] }, { categories: [{ ...category, sections: 'x' }], sections: [] }, { categories: [], sections: [{ ...section, products: '3' }] }]) assert.throws(() => parseCategories(broken));
  const featured = { id: 'f1', branchId: 'b1', shopName: 'فرن – فرع', sortOrder: 0, endsAt: null, createdAt: '2026-12-12T00:00:00.000Z', ended: false, shown: true };
  assert.equal(parseFeatured([featured])[0].id, 'f1');
  for (const broken of [{ ...featured, shown: 'yes' }, { ...featured, endsAt: 'soon' }, { ...featured, branchId: '' }]) assert.throws(() => parseFeatured([broken]));
  assert.throws(() => parseFeatured({}));
});
