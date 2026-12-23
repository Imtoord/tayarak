import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bannerEdit, bannerQuery, localValue, moment, parseBanners } from '../src/app/banners.mjs';
import { pictureSrc } from '../src/app/picture.mjs';

// The times in the form are Cairo's wherever the computer is; an admin abroad is the case that went wrong.
process.env.TZ = 'America/New_York';

test('sends a banner\'s details as a query the portal may request', () => {
  const query = bannerQuery({ title: '  خصم على العيش ', branchId: 'b1', sortOrder: '2', startsAt: '2030-01-01T10:00', endsAt: '' });
  assert.match(query, /^[a-zA-Z0-9_/?=&%.-]+$/, 'only characters the request paths allow');
  const params = new URLSearchParams(query);
  assert.equal(params.get('title'), 'خصم على العيش'); assert.equal(params.get('branchId'), 'b1'); assert.equal(params.get('sortOrder'), '2');
  assert.equal(params.get('startsAt'), '2030-01-01T08:00:00.000Z', '10:00 in Cairo'); assert.equal(params.has('endsAt'), false);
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

test('words on the picture and edits (owner, 17 December 2026)', () => {
  const params = new URLSearchParams(bannerQuery({ title: 'عروض', caption: ' كل احتياجاتك في مكان واحد ', badge: 'وتوصيل سريع' }));
  assert.equal(params.get('caption'), 'كل احتياجاتك في مكان واحد'); assert.equal(params.get('badge'), 'وتوصيل سريع');
  assert.equal(new URLSearchParams(bannerQuery({ title: 'عروض', caption: '' })).has('caption'), false);
  for (const values of [{ title: 'عروض', caption: 'ع' }, { title: 'عروض', badge: 'x'.repeat(25) }]) assert.throws(() => bannerQuery(values), error => error.status === 400);
  assert.deepEqual(bannerEdit({ title: ' خصم ', caption: '', badge: 'جديد', branchId: '', sortOrder: '3', startsAt: '', endsAt: '' }), { title: 'خصم', caption: null, badge: 'جديد', branchId: null, sortOrder: 3, startsAt: null, endsAt: null }, 'a cleared field is sent as cleared');
  assert.equal(localValue('2030-01-01T08:30:00.000Z'), '2030-01-01T10:30'); assert.equal(localValue(null), '');
  const row = { id: 'h1', title: 'عروض', branchId: null, shopName: null, sortOrder: 0, startsAt: null, endsAt: null, width: 1200, height: 450, imageUrl: 'banner-images/h1', thumbUrl: 'banner-images/h1?size=small', live: true, createdAt: '2026-12-11T00:00:00.000Z' };
  assert.deepEqual([parseBanners([row])[0].caption, parseBanners([{ ...row, caption: 'خصم', badge: null }])[0].caption], [null, 'خصم'], 'an older service has no words');
  assert.throws(() => parseBanners([{ ...row, caption: 5 }]));
});

test('dates are Cairo time, summer time too, and an edit shows the time that was typed', () => {
  assert.equal(new Date('2026-12-20T23:59').getUTCHours(), 4, 'this test runs as a computer in New York');
  assert.equal(moment('2026-12-20T23:59'), '2026-12-20T21:59:00.000Z'); assert.equal(moment('2026-07-01T23:59'), '2026-07-01T20:59:00.000Z');
  for (const typed of ['2026-12-20T23:59', '2026-07-01T00:00']) assert.equal(localValue(moment(typed)), typed);
  assert.equal(bannerEdit({ title: 'عروض', endsAt: '2026-12-20T23:59' }).endsAt, '2026-12-20T21:59:00.000Z');
});
