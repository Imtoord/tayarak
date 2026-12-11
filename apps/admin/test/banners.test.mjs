import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bannerQuery, moment, parseBanners } from '../src/app/banners.mjs';
import { pictureSrc } from '../src/app/picture.mjs';

test('sends a banner\'s details as a query the portal may request', () => {
  const query = bannerQuery({ title: '  خصم على العيش ', branchId: 'b1', sortOrder: '2', startsAt: '2030-01-01T10:00', endsAt: '' });
  assert.match(query, /^[a-zA-Z0-9_/?=&%.-]+$/, 'only characters the request paths allow');
  const params = new URLSearchParams(query);
  assert.equal(params.get('title'), 'خصم على العيش'); assert.equal(params.get('branchId'), 'b1'); assert.equal(params.get('sortOrder'), '2');
  assert.equal(params.get('startsAt'), new Date('2030-01-01T10:00').toISOString()); assert.equal(params.has('endsAt'), false);
  assert.equal(new URLSearchParams(bannerQuery({ title: 'عروض' })).get('sortOrder'), '0');
});

test('refuses what the service would refuse, in Egyptian Arabic', () => {
  for (const values of [{ title: 'ع' }, { title: 'x'.repeat(61) }, { title: 'عروض', sortOrder: '100' }, { title: 'عروض', sortOrder: '1.5' }, { title: 'عروض', startsAt: '2030-02-01T00:00', endsAt: '2030-01-01T00:00' }, { title: 'عروض', startsAt: 'yesterday' }]) assert.throws(() => bannerQuery(values), error => error.status === 400 && /[؀-ۿ]/.test(error.message));
  assert.equal(moment(''), undefined); assert.equal(moment(undefined), undefined);
});

test('reads the staff list and shows its pictures through the proxy', () => {
  const row = { id: 'h1', title: 'عروض', branchId: null, shopName: null, sortOrder: 0, startsAt: null, endsAt: '2030-01-01T00:00:00.000Z', width: 1200, height: 450, imageUrl: 'banner-images/h1', thumbUrl: 'banner-images/h1?size=small', live: true, createdAt: '2026-12-11T00:00:00.000Z' };
  assert.equal(parseBanners([row])[0].id, 'h1');
  for (const broken of [{ ...row, id: '../x' }, { ...row, live: 'yes' }, { ...row, endsAt: 'soon' }, { ...row, thumbUrl: 5 }]) assert.throws(() => parseBanners([broken]));
  assert.equal(pictureSrc(row.thumbUrl), '/api/banner-images/h1?size=small'); assert.equal(pictureSrc('shop-images/s1'), '/api/shop-images/s1');
  assert.equal(pictureSrc('banner-images/../../x'), null);
});
