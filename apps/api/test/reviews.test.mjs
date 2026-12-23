import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { hashPassword, hashToken } from '../dist/identity/password.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

describe('Ratings and reviews', () => {
  let L, rider, done, open, shopA, shopB, outsider, savedWindow;
  const put = (actor, o, kind, subject, body, key) => L.api(actor, `/orders/${o.id}/reviews/${kind}/${subject}`, 'PUT', body, key);
  const report = (actor, id, body = { reasonCode: 'ABUSIVE' }, key) => L.api(actor, `/reviews/${id}/reports`, 'POST', body, key);
  const row = (o, kind, subject) => L.db.review.findFirstOrThrow({ where: { orderId: o.id, kind, subjectId: subject } });
  const delivered = async (n = 2, from = 0) => { const o = await L.order(n, { from }); await L.advance(o); await L.assign(o, rider); await L.fund(o, rider); await L.collect(rider, n); await L.deliver(o, rider); return o; };
  const branchOf = (o, i = 0) => o.created.vendorOrders[i].branchId;

  before(async () => {
    savedWindow = process.env.REVIEW_WINDOW_DAYS; delete process.env.REVIEW_WINDOW_DAYS;
    L = await openRecoveryLab({ vendors: 3 });
    rider = await L.rider();
    done = await delivered(2);
    open = await L.order(1, { from: 2 }); await L.advance(open);
    shopA = branchOf(done, 0); shopB = branchOf(done, 1);
    const region = await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } });
    outsider = await L.user('SUPPORT', 'far support'); await L.db.regionMembership.create({ data: { userId: outsider.id, regionId: region.id } });
  });
  after(async () => { if (savedWindow === undefined) delete process.env.REVIEW_WINDOW_DAYS; else process.env.REVIEW_WINDOW_DAYS = savedWindow; await L?.close(); });

  it('stays closed until the owner sets the review window', async () => {
    const r = await put(done.customer, done, 'SHOP', shopA, { rating: 5 });
    assert.equal(r.status, 409); assert.match(r.body.message, /Reviews are not open/);
    const list = await L.ok(done.customer, `/orders/${done.id}/reviews`); assert.equal(list.open, false); assert.equal(list.items.every(i => !i.canReview), true);
    assert.equal(await L.db.review.count(), 0);
    process.env.REVIEW_WINDOW_DAYS = '30';
  });

  it('lets only the order customer rate what really belongs to a delivered order, with valid input', async () => {
    const stranger = await L.user('CUSTOMER'), good = { rating: 4 };
    { const r = await put(open.customer, open, 'SHOP', branchOf(open), good); assert.equal(r.status, 409, 'not delivered ' + JSON.stringify(r.body)); }
    assert.equal((await put(stranger, done, 'SHOP', shopA, good)).status, 404, 'wrong customer');
    assert.equal((await L.api(stranger, `/orders/${done.id}/reviews`)).status, 404);
    assert.equal((await put(done.customer, done, 'SHOP', L.branches[2].id, good)).status, 404, 'a shop that is not in the order');
    assert.equal((await put(done.customer, done, 'RIDER', 'nosuchrider', good)).status, 404);
    assert.equal((await put(done.customer, done, 'DRIVER', shopA, good)).status, 400);
    for (const rating of [0, 6, 1.5, '5', null, -1]) assert.equal((await put(done.customer, done, 'SHOP', shopA, { rating })).status, 400, `rating ${rating}`);
    assert.equal((await put(done.customer, done, 'SHOP', shopA, { rating: 5, comment: 'x'.repeat(501) })).status, 400);
    assert.equal((await put(done.customer, done, 'SHOP', shopA, { rating: 5, extra: 1 })).status, 400);
    for (const actor of [L.support, L.admin, L.merchantOf(shopA), rider]) assert.equal((await put(actor, done, 'SHOP', shopA, good)).status, 403);
    assert.equal((await L.api(null, `/orders/${done.id}/reviews`)).status, 401);
    assert.equal(await L.db.review.count(), 0);
    const list = await L.ok(done.customer, `/orders/${done.id}/reviews`); assert.equal(list.open, true);
    assert.deepEqual(list.items.map(i => i.kind).sort(), ['RIDER', 'SHOP', 'SHOP']); assert.equal(list.items.every(i => i.canReview && i.review === null), true);
    assert.equal((await L.ok(open.customer, `/orders/${open.id}/reviews`)).items.length, 0);
  });

  it('keeps one review per order and subject, even for concurrent duplicates, and allows one edit that keeps moderation', async () => {
    const key = randomUUID(), first = await put(done.customer, done, 'SHOP', shopA, { rating: 5, comment: 'ممتاز وسريع' }, key);
    assert.equal(first.status, 200); assert.deepEqual(Object.keys(first.body).sort(), ['id', 'rating', 'version'], 'no text in the stored answer');
    assert.equal((await put(done.customer, done, 'SHOP', shopA, { rating: 5, comment: 'ممتاز وسريع' }, key)).body.id, first.body.id, 'replay');
    assert.equal((await put(done.customer, done, 'SHOP', shopA, { rating: 1 })).status, 409, 'a second rating without the version');
    assert.equal((await put(done.customer, done, 'SHOP', shopB, { rating: 3 })).status, 200);
    assert.equal((await put(done.customer, done, 'RIDER', rider.profileId, { rating: 4, comment: 'محترم' })).status, 200);
    assert.equal((await put(done.customer, done, 'RIDER', rider.profileId, { rating: 4, expectedVersion: 7 })).status, 409, 'stale version');
    const race = await delivered(1, 2), subject = branchOf(race);
    const both = await Promise.all([put(race.customer, race, 'SHOP', subject, { rating: 5 }), put(race.customer, race, 'SHOP', subject, { rating: 1 })]);
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]); assert.equal(await L.db.review.count({ where: { orderId: race.id, kind: 'SHOP' } }), 1);
    const sameKey = randomUUID(), twin = await Promise.all([put(race.customer, race, 'RIDER', rider.profileId, { rating: 2 }, sameKey), put(race.customer, race, 'RIDER', rider.profileId, { rating: 2 }, sameKey)]);
    assert.equal(twin[0].body.id, twin[1].body.id); assert.equal(await L.db.review.count({ where: { orderId: race.id, kind: 'RIDER' } }), 1);
    // The edit: once, with the version, and it keeps a hidden review hidden.
    const mine = await row(done, 'RIDER', rider.profileId);
    await L.db.review.update({ where: { id: mine.id }, data: { status: 'HIDDEN' } });
    const edited = await put(done.customer, done, 'RIDER', rider.profileId, { rating: 5, comment: 'تعديل', expectedVersion: mine.version }); assert.equal(edited.status, 200);
    const after = await row(done, 'RIDER', rider.profileId); assert.equal(after.status, 'HIDDEN'); assert.equal(after.rating, 5); assert.equal(after.edited, true);
    assert.equal((await put(done.customer, done, 'RIDER', rider.profileId, { rating: 1, expectedVersion: after.version })).status, 409, 'only one edit');
    await L.db.review.update({ where: { id: mine.id }, data: { status: 'PUBLISHED' } });
    const list = await L.ok(done.customer, `/orders/${done.id}/reviews`), shop = list.items.find(i => i.subjectId === shopA);
    assert.equal(shop.review.rating, 5); assert.equal(shop.canReview, true); assert.equal(list.items.find(i => i.kind === 'RIDER').canReview, false);
  });

  it('refuses a rating after the window has closed', async () => {
    const late = await delivered(1, 2), at = new Date(Date.now() - 31 * 86400_000);
    await L.db.$transaction([L.db.$executeRawUnsafe('ALTER TABLE "SandboxDeliveryCompletion" DISABLE TRIGGER USER'), L.db.$executeRaw`UPDATE "SandboxDeliveryCompletion" SET "occurredAt"=${at} WHERE "orderId"=${late.id}`, L.db.$executeRawUnsafe('ALTER TABLE "SandboxDeliveryCompletion" ENABLE TRIGGER USER')]);
    const r = await put(late.customer, late, 'SHOP', branchOf(late), { rating: 4 }); assert.equal(r.status, 409); assert.match(r.body.message, /window/);
    assert.equal((await L.ok(late.customer, `/orders/${late.id}/reviews`)).open, false);
  });

  it('counts only published, real reviews and shows no author in public', async () => {
    const stranger = await L.user('CUSTOMER'), id = (await row(done, 'SHOP', shopA)).id;
    const before = await L.ok(stranger, `/catalog/branches/${shopA}/reviews`); assert.deepEqual([before.count, before.average, before.recent], [0, null, []], 'a synthetic order never counts');
    await L.db.review.update({ where: { id }, data: { isSandbox: false } });
    const shown = await L.ok(stranger, `/catalog/branches/${shopA}/reviews`);
    assert.equal(shown.count, 1); assert.equal(shown.average, 5); assert.deepEqual(Object.keys(shown.recent[0]).sort(), ['comment', 'month', 'rating']); assert.match(shown.recent[0].month, /^\d{4}-\d{2}$/);
    assert.doesNotMatch(JSON.stringify(shown), new RegExp(`${done.customer.id}|${done.customer.phone.slice(1)}|Synthetic|authorId|displayName`));
    const list = (await L.ok(stranger, `/catalog/branches?regionId=${L.region.id}`)).find(b => b.id === shopA); assert.deepEqual(list.rating, { average: 5, count: 1 });
    assert.equal((await L.api(stranger, `/catalog/branches/nosuchbranch/reviews`)).status, 404);
    for (const actor of [L.support, rider, L.merchantOf(shopA)]) assert.equal((await L.api(actor, `/catalog/branches/${shopA}/reviews`)).status, 403);
    await L.db.review.update({ where: { id }, data: { status: 'HIDDEN' } });
    assert.equal((await L.ok(stranger, `/catalog/branches/${shopA}/reviews`)).count, 0, 'hidden does not count');
    await L.db.review.update({ where: { id }, data: { status: 'PUBLISHED' } });
  });

  it('takes reports once per person from those who can see the review', async () => {
    const id = (await row(done, 'SHOP', shopA)).id, shop = L.merchantOf(shopA), stranger = await L.user('CUSTOMER'), finance = await L.user('FINANCE');
    await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    const key = randomUUID(), first = await report(shop, id, { reasonCode: 'FAKE', note: 'مش عميل عندنا' }, key); assert.equal(first.status, 201);
    assert.equal((await report(shop, id, { reasonCode: 'FAKE', note: 'مش عميل عندنا' }, key)).body.id, first.body.id, 'replay');
    assert.equal((await report(shop, id, { reasonCode: 'SPAM' })).status, 409, 'once per reporter');
    assert.equal((await report(stranger, id)).status, 201); assert.equal(await L.db.reviewReport.count({ where: { reviewId: id } }), 2);
    assert.equal((await report(done.customer, id)).status, 403, 'not your own');
    assert.equal((await report(L.merchantOf(shopB), id)).status, 404, 'another shop cannot see it'); assert.equal((await report(rider, id)).status, 404); assert.equal((await report(finance, id)).status, 404); assert.equal((await report(outsider, id)).status, 404);
    assert.equal((await report(shop, id, { reasonCode: 'NOPE' })).status, 400); assert.equal((await report(shop, id, { reasonCode: 'SPAM', note: 'x'.repeat(201) })).status, 400);
    assert.equal((await report(shop, 'nosuchreview')).status, 404); assert.equal((await report(null, id)).status, 401);
    const riderReview = await row(done, 'RIDER', rider.profileId); assert.equal((await report(rider, riderReview.id, { reasonCode: 'ABUSIVE' })).status, 201, 'a rider can report their own rating');
    assert.equal((await report(L.merchantOf(shopA), riderReview.id)).status, 404);
  });

  it('lets a shop see its ratings and appeal a published review once', async () => {
    const id = (await row(done, 'SHOP', shopA)).id, shop = L.merchantOf(shopA), other = L.merchantOf(shopB);
    const seen = await L.ok(shop, `/merchant/reviews?branchId=${shopA}`); assert.equal(seen.items.length, 1); assert.equal(seen.items[0].id, id); assert.equal(seen.count, 1);
    assert.doesNotMatch(JSON.stringify(seen), new RegExp(`${done.customer.id}|Synthetic CUSTOMER|authorId`));
    assert.equal((await L.api(other, `/merchant/reviews?branchId=${shopA}`)).status, 404);
    for (const actor of [done.customer, rider, L.support]) assert.equal((await L.api(actor, `/merchant/reviews?branchId=${shopA}`)).status, 403);
    assert.equal((await L.api(shop, `/reviews/${id}/appeal`, 'POST', {})).status, 400);
    assert.equal((await L.api(other, `/reviews/${id}/appeal`, 'POST', { note: 'x' })).status, 404);
    for (const actor of [done.customer, rider, L.support]) assert.equal((await L.api(actor, `/reviews/${id}/appeal`, 'POST', { note: 'x' })).status, 403);
    const key = randomUUID(), appeal = await L.api(shop, `/reviews/${id}/appeal`, 'POST', { note: 'العميل ده مش من عندنا' }, key); assert.equal(appeal.status, 201); assert.equal(appeal.body.status, 'OPEN');
    assert.equal((await L.api(shop, `/reviews/${id}/appeal`, 'POST', { note: 'العميل ده مش من عندنا' }, key)).body.id, appeal.body.id);
    assert.equal((await L.api(shop, `/reviews/${id}/appeal`, 'POST', { note: 'تاني' })).status, 409, 'once');
    assert.equal((await L.ok(shop, `/merchant/reviews?branchId=${shopA}`)).items[0].appeal.status, 'OPEN');
  });

  it('keeps moderation to support and admins of the review region, with a reason, events and audit rows', async () => {
    const review = await row(done, 'SHOP', shopA), id = review.id, q = `/moderation/reviews?regionId=${L.region.id}`, finance = await L.user('FINANCE');
    await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    for (const actor of [done.customer, L.merchantOf(shopA), rider, finance]) { assert.equal((await L.api(actor, q)).status, 403, actor.role); assert.equal((await L.api(actor, `/reviews/${id}/moderation`, 'POST', { action: 'HIDE', reason: 'x', expectedVersion: review.version })).status, 403); assert.equal((await L.api(actor, `/reviews/${id}/appeal/decision`, 'POST', { outcome: 'KEEP', reason: 'x', expectedVersion: review.version })).status, 403); }
    assert.equal((await L.api(outsider, q)).status, 404); assert.equal((await L.api(outsider, `/reviews/${id}/moderation`, 'POST', { action: 'HIDE', reason: 'x', expectedVersion: review.version })).status, 404); assert.equal((await L.api(outsider, `/reviews/${id}/appeal/decision`, 'POST', { outcome: 'KEEP', reason: 'x', expectedVersion: review.version })).status, 404);
    assert.equal((await L.api(null, q)).status, 401);
    const queue = await L.ok(L.support, q), item = queue.items.find(i => i.id === id);
    assert.equal(item.reports.length, 2); assert.equal(item.appeal.status, 'OPEN'); assert.equal(item.comment, 'ممتاز وسريع');
    assert.doesNotMatch(JSON.stringify(queue), new RegExp(`${done.customer.id}|Synthetic CUSTOMER|reporterId|authorId`));
    const hide = (body, actor = L.support, key) => L.api(actor, `/reviews/${id}/moderation`, 'POST', body, key);
    assert.equal((await hide({ action: 'HIDE', expectedVersion: review.version })).status, 400, 'a reason is required'); assert.equal((await hide({ action: 'HIDE', reason: '  ', expectedVersion: review.version })).status, 400);
    assert.equal((await hide({ action: 'DELETE', reason: 'x', expectedVersion: review.version })).status, 400);
    assert.equal((await hide({ action: 'HIDE', reason: 'x', expectedVersion: review.version + 5 })).status, 409);
    assert.equal((await hide({ action: 'RESTORE', reason: 'x', expectedVersion: review.version })).status, 409, 'not hidden yet');
    const key = randomUUID(), hidden = await hide({ action: 'HIDE', reason: 'ألفاظ مسيئة', expectedVersion: review.version }, L.support, key); assert.equal(hidden.status, 201); assert.equal(hidden.body.status, 'HIDDEN');
    assert.equal((await hide({ action: 'HIDE', reason: 'ألفاظ مسيئة', expectedVersion: review.version }, L.support, key)).body.version, hidden.body.version, 'replay');
    assert.equal((await hide({ action: 'HIDE', reason: 'x', expectedVersion: review.version })).status, 409, 'stale');
    const hiddenRow = await row(done, 'SHOP', shopA); assert.equal(hiddenRow.comment, 'ممتاز وسريع'); assert.equal(hiddenRow.rating, 5, 'moderation never edits the words or the stars');
    assert.equal((await L.ok(L.support, q)).items.find(i => i.id === id).status, 'HIDDEN');
    assert.equal((await L.ok(L.merchantOf(shopA), `/merchant/reviews?branchId=${shopA}`)).items.length, 0, 'a hidden review leaves the shop list');
    const restored = await hide({ action: 'RESTORE', reason: 'تمت المراجعة', expectedVersion: hidden.body.version }, L.admin); assert.equal(restored.status, 201); assert.equal(restored.body.status, 'PUBLISHED');
    const decide = (body, actor = L.support, key) => L.api(actor, `/reviews/${id}/appeal/decision`, 'POST', body, key);
    assert.equal((await decide({ outcome: 'MAYBE', reason: 'x', expectedVersion: restored.body.version })).status, 400); assert.equal((await decide({ outcome: 'KEEP', expectedVersion: restored.body.version })).status, 400);
    assert.equal((await decide({ outcome: 'KEEP', reason: 'x', expectedVersion: 0 })).status, 409);
    const decided = await decide({ outcome: 'KEEP', reason: 'التقييم صحيح', expectedVersion: restored.body.version }); assert.equal(decided.status, 201); assert.equal(decided.body.status, 'PUBLISHED');
    assert.equal((await decide({ outcome: 'HIDE', reason: 'تاني', expectedVersion: decided.body.version })).status, 409, 'an appeal is decided once');
    assert.deepEqual((await L.db.reviewModerationEvent.findMany({ where: { reviewId: id }, orderBy: { createdAt: 'asc' } })).map(e => [e.action, e.outcome, e.actorId]), [['HIDE', null, L.support.id], ['RESTORE', null, L.admin.id], ['APPEAL_DECIDED', 'KEEP', L.support.id]]);
    assert.deepEqual((await L.db.auditLog.findMany({ where: { entityKind: 'Review', entityId: id }, orderBy: { createdAt: 'asc' } })).map(a => a.action), ['REVIEW_HIDDEN', 'REVIEW_RESTORED', 'REVIEW_APPEAL_DECIDED']);
    assert.equal((await L.db.reviewAppeal.findUniqueOrThrow({ where: { reviewId: id } })).status, 'DECIDED');
    // An appeal decided with HIDE takes the review down; the review of the other shop shows the same.
    const b = await row(done, 'SHOP', shopB); assert.equal((await L.api(L.merchantOf(shopB), `/reviews/${b.id}/appeal`, 'POST', { note: 'غير عادل' })).status, 201);
    const gone = await L.api(L.support, `/reviews/${b.id}/appeal/decision`, 'POST', { outcome: 'HIDE', reason: 'مخالف', expectedVersion: b.version }); assert.equal(gone.body.status, 'HIDDEN');
    assert.equal((await L.api(L.merchantOf(shopB), `/reviews/${b.id}/appeal`, 'POST', { note: 'x' })).status, 409);
  });

  it('lists what waits for a decision, open appeals first, and keeps decided reviews apart, page by page', async () => {
    const region = await L.db.region.create({ data: { slug: `busy-${randomUUID()}`, name: 'Synthetic busy region' } }), staff = await L.user('SUPPORT', 'busy support');
    await L.db.regionMembership.create({ data: { userId: staff.id, regionId: region.id } });
    const branch = await L.db.vendorBranch.create({ data: { vendorId: L.branches[0].vendorId, regionId: region.id, label: 'Synthetic busy branch', addressText: 'Synthetic', latitude: 27, longitude: 31 } });
    const shop = await L.user('MERCHANT', 'busy shop'), author = await L.user('CUSTOMER'), reporter = await L.user('CUSTOMER'), start = Date.now() - 40 * 86_400_000;
    await L.db.branchMembership.create({ data: { userId: shop.id, branchId: branch.id } });
    const make = async i => {
      const order = await L.db.order.create({ data: { customerId: author.id, regionId: region.id, isSandbox: true, idempotencyKey: randomUUID(), destinationText: 'Synthetic', destinationLat: 27, destinationLng: 31, productsTotalPiasters: 0 } });
      return L.db.review.create({ data: { orderId: order.id, regionId: region.id, kind: 'SHOP', subjectId: branch.id, authorId: author.id, rating: 1, createdAt: new Date(start + i * 60_000) } });
    };
    const flag = review => L.db.reviewReport.create({ data: { reviewId: review.id, reporterId: reporter.id, reasonCode: 'SPAM' } });
    const q = (extra = '') => `/moderation/reviews?regionId=${region.id}${extra}`;
    const all = async extra => { const ids = []; for (let after = ''; after !== null;) { const page = await L.ok(staff, q(`${extra}${after && `&after=${after}`}`)); assert.ok(page.items.length <= 50); ids.push(...page.items.map(i => i.id)); after = page.nextAfter; } return ids; };
    const decided = [];
    for (let i = 0; i < 51; i++) { const review = await make(i); await flag(review); await L.db.reviewModerationEvent.create({ data: { reviewId: review.id, actorId: staff.id, action: 'HIDE', reason: 'Synthetic', createdAt: new Date(Date.now() + 1000) } }); decided.push(review.id); }
    assert.deepEqual(await L.ok(staff, q()), { items: [], nextAfter: null });
    // A new report and, on a younger review, a shop's appeal: both are listed, the appeal first.
    const reported = await make(60), appealed = await make(70);
    await flag(reported); await L.ok(shop, `/reviews/${appealed.id}/appeal`, 'POST', { note: 'العميل ده مش من عندنا' });
    assert.deepEqual(await all(''), [appealed.id, reported.id]);
    assert.deepEqual(await all('&state=HANDLED'), decided.reverse(), 'the newest first, each once');
    // Deciding moves a review from one list to the other; a later report brings it back.
    await L.ok(staff, `/reviews/${reported.id}/moderation`, 'POST', { action: 'HIDE', reason: 'Synthetic', expectedVersion: 0 });
    await L.ok(staff, `/reviews/${appealed.id}/appeal/decision`, 'POST', { outcome: 'KEEP', reason: 'Synthetic', expectedVersion: 0 });
    assert.deepEqual(await all(''), []); assert.deepEqual((await all('&state=HANDLED')).slice(0, 2), [appealed.id, reported.id]);
    await new Promise(resolve => setTimeout(resolve, 5)); await flag(appealed);
    assert.deepEqual(await all(''), [appealed.id]);
    // More than one page of waiting reports.
    const waiting = [];
    for (let i = 0; i < 55; i++) { const review = await make(100 + i); await flag(review); waiting.push(review.id); }
    assert.deepEqual(await all(''), [appealed.id, ...waiting], 'oldest first, each once');
    for (const bad of ['&state=ALL', '&after=x', '&after=2-abc']) assert.equal((await L.api(staff, q(bad))).status, 400, bad);
    assert.equal((await L.api(staff, q('&after=1-nobody'))).status, 404);
  });

  it('shows riders their own rating and staff theirs, never to others', async () => {
    const mine = await row(done, 'RIDER', rider.profileId), other = await L.rider();
    assert.deepEqual(await L.ok(rider, '/rider/rating'), { average: null, count: 0 }, 'a synthetic order never counts');
    await L.db.review.update({ where: { id: mine.id }, data: { isSandbox: false } });
    assert.deepEqual(await L.ok(rider, '/rider/rating'), { average: 5, count: 1 }); assert.deepEqual(await L.ok(other, '/rider/rating'), { average: null, count: 0 });
    assert.deepEqual(await L.ok(L.support, `/moderation/riders/${rider.profileId}/rating?regionId=${L.region.id}`), { average: 5, count: 1 });
    assert.equal((await L.api(outsider, `/moderation/riders/${rider.profileId}/rating?regionId=${L.region.id}`)).status, 404);
    for (const actor of [done.customer, L.merchantOf(shopA)]) { assert.equal((await L.api(actor, '/rider/rating')).status, 403); assert.equal((await L.api(actor, `/moderation/riders/${rider.profileId}/rating?regionId=${L.region.id}`)).status, 403); }
    await L.db.review.update({ where: { id: mine.id }, data: { status: 'HIDDEN' } }); assert.equal((await L.ok(rider, '/rider/rating')).count, 0);
  });

  it('drops the comment, but keeps the rating, when the customer deletes the account', async () => {
    const o = await delivered(1, 2), subject = branchOf(o);
    assert.equal((await put(o.customer, o, 'SHOP', subject, { rating: 2, comment: 'بطيء جدًا' })).status, 200);
    const password = 'a long synthetic password 1', hash = await hashPassword(password);
    await L.db.user.update({ where: { id: o.customer.id }, data: { passwordHash: hash } });
    const token = randomBytes(32).toString('base64url'); await L.db.authSession.create({ data: { userId: o.customer.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } });
    const url = `${await L.app.getUrl()}/api/auth/account/deletion`, send = (headers, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await send({}, { password, confirm: 'DELETE' })).status, 401, 'needs a session');
    assert.equal((await send({ Authorization: `Bearer ${token}` }, { password, confirm: 'DELETE' })).status, 204);
    const kept = await row(o, 'SHOP', subject); assert.equal(kept.comment, null); assert.equal(kept.rating, 2);
    assert.equal((await L.db.user.findUniqueOrThrow({ where: { id: kept.authorId } })).isActive, false);
  });
});
