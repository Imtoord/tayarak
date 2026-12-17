import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { referralProblems } from '../dist/referrals/gate.js';
import { metersBetween, settleReferral, sweepReferrals } from '../dist/referrals/engine.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { ConfigError, loadConfig } from '../dist/config.js';
import { fakeInbox } from '../dist/identity/email.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// F10.8 referrals and loyalty credits, end to end through the public API in an owned synthetic schema.
const minute = 60_000, day = 86_400_000;
const iso = offset => new Date(Date.now() + offset).toISOString();
const names = ['REFERRAL_REWARDS_APPROVED', 'REFERRAL_ATTACH_DAYS', 'REFERRAL_BURST_PER_DAY', 'EMAIL_PROVIDER'], saved = {};
let L, admin2, finance, far, farAdmin, superAdmin, campaign;

const mine = customer => L.ok(customer, '/customer/referral');
const attach = (customer, code, key) => L.api(customer, '/customer/referral/attach', 'POST', { code }, key);
const referralOf = refereeId => L.db.referral.findUnique({ where: { refereeId } });
const terms = (overrides = {}) => ({ regionId: L.region.id, startsAt: iso(-minute), endsAt: iso(30 * day), referrerRewardPiasters: 2500, refereeRewardPiasters: 1500, minOrderGoodsPiasters: 1500, rewardMinGoodsPiasters: 0, rewardValidDays: 30, reason: 'Synthetic referral campaign', ...overrides });
/** A new customer who attached `referrer`'s code. */
async function referee(referrer) {
  const { code } = await mine(referrer), customer = await L.user('CUSTOMER');
  assert.equal((await attach(customer, code)).status, 201);
  return customer;
}
async function cartOf(customer, products = [L.products[0]]) {
  let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
  for (const p of products) cart = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
  return cart;
}
/** The synthetic checkout of L.order, for a customer we already have. */
async function orderFor(customer, n) {
  const cart = await cartOf(customer, L.products.slice(0, n));
  const quote = await L.ok(customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.008, destinationLng: 31.008, locationConsent: true });
  const review = await L.ok(customer, `/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
  const created = await L.ok(customer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: cart.version, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })) });
  return { id: created.id, customer, created, mode: 'CUSTOMER_DIRECT' };
}
/** Placed, prepared, funded, collected and handed over: the order is DELIVERED through the sandbox completion. */
async function delivered(customer, n = 2) {
  const o = await orderFor(customer, n), r = await L.rider();
  await L.advance(o); await L.assign(o, r); await L.fund(o); await L.collect(r, n); await L.deliver(o, r);
  assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'DELIVERED');
  return o;
}
/** A plain sandbox order without a quote, optionally with a code. */
const simple = (customer, cart, promotionCode) => L.api(customer, '/orders', 'POST', { cartVersion: cart.version, destinationText: 'Synthetic referral destination', destinationLat: 27.008, destinationLng: 31.008, ...(promotionCode ? { promotionCode } : {}) });
const preview = async (customer, code) => { await cartOf(customer); return L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code }); };

describe('Referrals and loyalty credits', { concurrency: false }, () => {
  before(async () => {
    for (const name of names) saved[name] = process.env[name];
    delete process.env.REFERRAL_REWARDS_APPROVED;
    Object.assign(process.env, { REFERRAL_ATTACH_DAYS: '7', REFERRAL_BURST_PER_DAY: '3', EMAIL_PROVIDER: 'fake' });
    L = await openRecoveryLab({ vendors: 2 });
    admin2 = await L.user('ADMIN', 'second admin'); finance = await L.user('FINANCE'); superAdmin = await L.user('SUPER_ADMIN');
    for (const row of [admin2, finance]) await L.db.regionMembership.create({ data: { userId: row.id, regionId: L.region.id } });
    far = await L.db.region.create({ data: { slug: `referral-far-${randomUUID()}`, name: 'Synthetic far region' } });
    farAdmin = await L.user('ADMIN', 'far admin'); await L.db.regionMembership.create({ data: { userId: farAdmin.id, regionId: far.id } });
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'email:' } } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const name of names) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; });

  it('checks the D13 gate and the abuse settings at startup, with no defaults', () => {
    const dev = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/tayarak_dev', IDENTITY_STAFF_MFA_REQUIRED: 'false' };
    const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/tayarak', IDENTITY_MFA_KEY: 'ab'.repeat(32), CLIENT_ORIGINS: 'https://portal.example.test' };
    assert.deepEqual(referralProblems({}), []); assert.deepEqual(referralProblems({ REFERRAL_REWARDS_APPROVED: 'false' }), []);
    assert.equal(referralProblems({ REFERRAL_REWARDS_APPROVED: 'yes' }).length, 1);
    assert.equal(referralProblems({ REFERRAL_ATTACH_DAYS: '0' }).length, 1); assert.equal(referralProblems({ REFERRAL_BURST_PER_DAY: 'many' }).length, 1);
    loadConfig(dev); loadConfig({ ...dev, REFERRAL_REWARDS_APPROVED: 'true', REFERRAL_ATTACH_DAYS: '7', REFERRAL_BURST_PER_DAY: '5' }); loadConfig(prod);
    for (const env of [{ ...dev, REFERRAL_REWARDS_APPROVED: 'maybe' }, { ...prod, REFERRAL_REWARDS_APPROVED: 'true' }, { ...dev, REFERRAL_ATTACH_DAYS: '-1' }])
      assert.throws(() => loadConfig(env), error => error instanceof ConfigError && error.problems.some(p => p.startsWith('REFERRAL_')));
    assert.ok(Math.abs(metersBetween({ lat: 27, lng: 31 }, { lat: 27.00027, lng: 31 }) - 30) < 1, 'about 30 m');
  });

  it('gives each customer one stable, non-guessable code, also under parallel first calls', async () => {
    const customer = await L.user('CUSTOMER');
    const first = await Promise.all(Array.from({ length: 5 }, () => mine(customer)));
    assert.equal(new Set(first.map(r => r.code)).size, 1); assert.match(first[0].code, /^[A-HJKMNP-Z2-9]{10}$/);
    assert.equal((await mine(customer)).code, first[0].code, 'stable');
    const others = await Promise.all(Array.from({ length: 20 }, async () => (await mine(await L.user('CUSTOMER'))).code));
    assert.equal(new Set([first[0].code, ...others]).size, 21, 'unique');
    assert.equal(await L.db.referralCode.count({ where: { customerId: customer.id } }), 1);
    await assert.rejects(L.db.referralCode.update({ where: { customerId: customer.id }, data: { code: 'ABCDEFGHJK' } }), /never change/);
  });

  it('attaches a code once, before a first order, inside the window; never one\'s own', async () => {
    const referrer = await L.user('CUSTOMER'), { code } = await mine(referrer);
    assert.equal((await attach(referrer, code)).status, 409, 'self-referral');
    const customer = await L.user('CUSTOMER');
    assert.equal((await attach(customer, 'NOPE')).status, 400);
    assert.equal((await attach(customer, 'ABCDEFGHJK')).status, 404);
    const key = randomUUID(), done = await attach(customer, code.toLowerCase().replace(/(.{5})/, '$1-'), key);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.deepEqual((await attach(customer, code.toLowerCase().replace(/(.{5})/, '$1-'), key)).body, done.body, 'idempotent replay');
    assert.equal((await attach(customer, code)).status, 409, 'once');
    assert.equal((await attach(customer, (await mine(await L.user('CUSTOMER'))).code)).status, 409, 'not a second referrer');
    const row = await referralOf(customer.id);
    assert.deepEqual([row.referrerId, row.outcome, row.flagged], [referrer.id, 'PENDING', false]); assert.ok(row.attachedAt);
    await assert.rejects(L.db.referral.create({ data: { referrerId: referrer.id, refereeId: customer.id, code } }), /Unique constraint|refereeId/, 'one per referee in the database');
    await assert.rejects(L.db.referral.create({ data: { referrerId: referrer.id, refereeId: referrer.id, code } }), /Referral_valid|check constraint/i, 'never oneself in the database');
    const viewed = await mine(customer); assert.equal(viewed.hasReferrer, true); assert.equal(viewed.canAttach, false);

    const buyer = await L.user('CUSTOMER'); assert.equal((await mine(buyer)).canAttach, true);
    assert.equal((await simple(buyer, await cartOf(buyer))).status, 201);
    assert.equal((await mine(buyer)).canAttach, false);
    assert.equal((await attach(buyer, code)).status, 409, 'after a first order');
    const old = await L.user('CUSTOMER'); await L.db.user.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 8 * day) } });
    assert.equal((await attach(old, code)).status, 409, 'after REFERRAL_ATTACH_DAYS');
    delete process.env.REFERRAL_BURST_PER_DAY;
    try { assert.equal((await attach(await L.user('CUSTOMER'), code)).status, 503, 'closed while a setting is unset'); } finally { process.env.REFERRAL_BURST_PER_DAY = '3'; }
  });

  it('attaches a code at sign-up, and a wrong code refuses the sign-up', async () => {
    const referrer = await L.user('CUSTOMER'), { code } = await mine(referrer);
    // Customers sign up by email (no SMS, owner 18 December 2026); the code arrives in the fake inbox.
    const local = '010' + String(randomBytes(4).readUInt32BE() % 1e8).padStart(8, '0'), phone = '+2' + local, email = `invited.${randomBytes(5).toString('hex')}@example.test`;
    const sent = await L.ok(null, '/auth/customer/sign-up/code', 'POST', { email });
    for (let i = 0; i < 50 && !fakeInbox.some(m => m.to === email); i++) await new Promise(r => setTimeout(r, 20));
    const { ticket } = await L.ok(null, '/auth/email/verify', 'POST', { challengeId: sent.challengeId, code: /\d{6}/.exec(fakeInbox.filter(m => m.to === email).at(-1).subject)[0] });
    const body = { ticket, displayName: 'عميل مدعو', phone: local, password: randomBytes(12).toString('hex') };
    assert.equal((await L.api(null, '/auth/customer/sign-up', 'POST', { ...body, referralCode: 'ABCDEFGHJK' })).status, 404);
    assert.equal(await L.db.user.count({ where: { phone } }), 0, 'nothing created');
    assert.equal((await L.api(null, '/auth/customer/sign-up', 'POST', { ...body, referralCode: code })).status, 201, 'the ticket still works');
    const user = await L.db.user.findUniqueOrThrow({ where: { phone } }), row = await referralOf(user.id);
    assert.equal(row.referrerId, referrer.id);
    assert.equal((await L.db.referralEvent.findFirstOrThrow({ where: { referralId: row.id, kind: 'ATTACHED' } })).note, 'SIGN_UP');
  });

  it('flags a referee saving an address within 50 m of the referrer, at attachment or later', async () => {
    const referrer = await L.user('CUSTOMER'), { code } = await mine(referrer);
    await L.ok(referrer, '/customer/addresses', 'POST', { label: 'Home', details: 'Synthetic home', latitude: 27.2, longitude: 31.2 });
    const near = await L.user('CUSTOMER');
    await L.ok(near, '/customer/addresses', 'POST', { label: 'Home', details: 'Synthetic next door', latitude: 27.20027, longitude: 31.2 });
    assert.equal((await attach(near, code)).status, 201);
    const flagged = await referralOf(near.id);
    assert.equal(flagged.flagged, true);
    assert.equal((await L.db.referralAlert.findFirstOrThrow({ where: { referralId: flagged.id } })).kind, 'SHARED_ADDRESS');
    const farAway = await L.user('CUSTOMER');
    await L.ok(farAway, '/customer/addresses', 'POST', { label: 'Home', details: 'Synthetic other street', latitude: 27.201, longitude: 31.2 });
    assert.equal((await attach(farAway, code)).status, 201);
    assert.equal((await referralOf(farAway.id)).flagged, false, '111 m away is not flagged');
    await assert.rejects(L.db.referralAlert.updateMany({ where: { referralId: flagged.id }, data: { detail: 'x' } }), /append-only/);
    await assert.rejects(L.db.referral.update({ where: { id: flagged.id }, data: { flagged: false } }), /Invalid referral change/, 'a flag is never cleared silently');
  });

  it('flags a referrer gaining more than REFERRAL_BURST_PER_DAY referees in 24 hours, even in parallel', async () => {
    const referrer = await L.user('CUSTOMER'), { code } = await mine(referrer);
    const customers = await Promise.all(Array.from({ length: 5 }, () => L.user('CUSTOMER')));
    const results = await Promise.all(customers.map(c => attach(c, code)));
    assert.deepEqual(results.map(r => r.status), Array(5).fill(201));
    const rows = await L.db.referral.findMany({ where: { referrerId: referrer.id } });
    assert.equal(rows.filter(r => r.flagged).length, 2, 'the 4th and 5th');
    assert.equal(await L.db.referralAlert.count({ where: { referrerId: referrer.id, kind: 'BURST' } }), 2);
  });

  it('enforces the authorization matrix and the two-person activation', async () => {
    const customer = await L.user('CUSTOMER');
    for (const actor of [customer, L.merchants[0], L.support, finance]) assert.equal((await L.api(actor, '/admin/referral-campaigns', 'POST', terms())).status, 403, actor.role);
    assert.equal((await L.api(farAdmin, '/admin/referral-campaigns', 'POST', terms())).status, 404, 'admin of another region');
    for (const [bad, label] of [[{ referrerRewardPiasters: 0 }, 'zero reward'], [{ endsAt: iso(-2 * minute) }, 'ends first'], [{ rewardValidDays: 0 }, 'no validity'], [{ startsAt: '2026-12-01' }, 'no zone'], [{ extra: 1 }, 'unknown field']])
      assert.equal((await L.api(L.admin, '/admin/referral-campaigns', 'POST', terms(bad))).status, 400, label);
    const draft = await L.ok(L.admin, '/admin/referral-campaigns', 'POST', terms());
    assert.equal(draft.status, 'DRAFT');
    assert.equal((await L.api(L.admin, `/admin/referral-campaigns/${draft.id}/activate`, 'POST', { expectedVersion: draft.version })).status, 403, 'not the author');
    assert.equal((await L.api(farAdmin, `/admin/referral-campaigns/${draft.id}/activate`, 'POST', { expectedVersion: draft.version })).status, 404);
    assert.equal((await L.api(customer, `/admin/referral-campaigns/${draft.id}/activate`, 'POST', { expectedVersion: draft.version })).status, 403);
    assert.equal((await L.api(admin2, `/admin/referral-campaigns/${draft.id}/activate`, 'POST', { expectedVersion: draft.version + 1 })).status, 409, 'stale');
    campaign = await L.ok(admin2, `/admin/referral-campaigns/${draft.id}/activate`, 'POST', { expectedVersion: draft.version });
    assert.equal(campaign.status, 'ACTIVE');
    const second = await L.ok(L.admin, '/admin/referral-campaigns', 'POST', terms());
    assert.equal((await L.api(admin2, `/admin/referral-campaigns/${second.id}/activate`, 'POST', { expectedVersion: second.version })).status, 409, 'one active campaign per region');
    const ended = await L.ok(L.admin, `/admin/referral-campaigns/${second.id}/end`, 'POST', { expectedVersion: second.version, reason: 'Synthetic duplicate' });
    assert.equal(ended.status, 'ENDED');
    assert.equal((await L.api(admin2, `/admin/referral-campaigns/${second.id}/activate`, 'POST', { expectedVersion: ended.version })).status, 409, 'ENDED is final');
    await assert.rejects(L.db.referralCampaign.update({ where: { id: campaign.id }, data: { referrerRewardPiasters: 99999 } }), /terms never change/);
    // Reading: finance and region staff; not support, customers or another region.
    assert.equal((await L.api(finance, `/admin/referral-campaigns?regionId=${L.region.id}`)).status, 200);
    for (const [actor, status] of [[L.support, 403], [customer, 403], [farAdmin, 404]]) assert.equal((await L.api(actor, `/admin/referral-campaigns?regionId=${L.region.id}`)).status, status);
    assert.equal((await L.api(L.admin, '/admin/referral-alerts')).status, 400, 'regional staff name the region');
    assert.equal((await L.api(superAdmin, '/admin/referral-alerts')).status, 200);
    for (const [actor, status] of [[customer, 403], [L.support, 403], [farAdmin, 404]]) assert.equal((await L.api(actor, `/admin/referral-alerts?regionId=${L.region.id}`)).status, status);
    for (const actor of [L.admin, L.merchants[0], L.support]) {
      assert.equal((await L.api(actor, '/customer/referral')).status, 403, actor.role);
      assert.equal((await L.api(actor, '/customer/referral/attach', 'POST', { code: 'ABCDEFGHJK' })).status, 403, actor.role);
    }
    assert.equal((await L.api(customer, '/customer/referral/attach', 'POST', { code: 'ABCDEFGHJK', extra: 1 })).status, 400);
    const audits = await L.db.auditLog.findMany({ where: { entityKind: 'ReferralCampaign', entityId: draft.id } });
    assert.deepEqual(audits.map(a => a.action).sort(), ['REFERRAL_CAMPAIGN_ACTIVATED', 'REFERRAL_CAMPAIGN_CREATED']);
  });

  it('with D13 unset: grants nothing and records what would have qualified', { timeout: 120_000 }, async () => {
    assert.equal(process.env.REFERRAL_REWARDS_APPROVED, undefined);
    const referrer = await L.user('CUSTOMER'), customer = await referee(referrer);
    const before = await L.db.promotion.count({ where: { ownerCustomerId: { not: null } } });
    const o = await delivered(customer, 2);
    const row = await referralOf(customer.id);
    assert.deepEqual([row.outcome, row.orderId, row.campaignId, row.qualifiedGoodsPiasters], ['WOULD_QUALIFY', o.id, campaign.id, 2001]);
    assert.equal(await L.db.referralReward.count({ where: { referralId: row.id } }), 0);
    assert.equal(await L.db.promotion.count({ where: { ownerCustomerId: { not: null } } }), before, 'no credit created');
    assert.equal((await L.db.referralEvent.findFirstOrThrow({ where: { referralId: row.id, kind: 'WOULD_QUALIFY' } })).amountPiasters, 4000);
    const report = (await L.ok(finance, `/admin/referral-campaigns?regionId=${L.region.id}`)).items.find(c => c.id === campaign.id);
    assert.equal(report.stats.wouldQualify, 1); assert.equal(report.stats.wouldGrantPiasters, 4000); assert.equal(report.stats.rewards.granted, 0);
    // A later approval does not reach back: the referral was decided once.
    process.env.REFERRAL_REWARDS_APPROVED = 'true';
    try { await L.db.$transaction(tx => settleReferral(tx, o.id)); assert.equal(await L.db.referralReward.count({ where: { referralId: row.id } }), 0); } finally { delete process.env.REFERRAL_REWARDS_APPROVED; }
  });

  it('with D13 approved (test only): grants once, uses once, never for another customer, and revokes on return', { timeout: 180_000 }, async () => {
    process.env.REFERRAL_REWARDS_APPROVED = 'true';
    try {
      // Below the campaign minimum: decided, not qualified.
      const smallReferrer = await L.user('CUSTOMER'), small = await referee(smallReferrer);
      await delivered(small, 1);
      assert.deepEqual([(await referralOf(small.id)).outcome, (await referralOf(small.id)).decisionNote], ['NOT_QUALIFIED', 'MIN_TOTAL']);

      const referrer = await L.user('CUSTOMER', 'نادية'), customer = await referee(referrer);
      // An address saved after attaching is checked again at the decision: here it is far, so no flag.
      await L.ok(customer, '/customer/addresses', 'POST', { label: 'Home', details: 'Synthetic', latitude: 27.3, longitude: 31.3 });
      const o = await delivered(customer, 2);
      const row = await referralOf(customer.id);
      assert.equal(row.outcome, 'REWARDED');
      let rewards = await L.db.referralReward.findMany({ where: { referralId: row.id }, include: { promotion: true } });
      assert.deepEqual(rewards.map(r => [r.role, r.customerId, r.amountPiasters]).sort(), [['REFEREE', customer.id, 1500], ['REFERRER', referrer.id, 2500]]);
      for (const r of rewards) {
        assert.deepEqual([r.promotion.ownerCustomerId, r.promotion.status, r.promotion.perCustomerLimit, r.promotion.totalLimit, r.promotion.funding, r.promotion.kind], [r.customerId, 'ACTIVE', 1, 1, 'PLATFORM', 'FIXED_GOODS']);
        assert.equal(r.expiresAt.getTime(), r.promotion.endsAt.getTime());
      }
      // Replays and parallel delivery events change nothing.
      await L.db.$transaction(tx => settleReferral(tx, o.id));
      await Promise.all(Array.from({ length: 5 }, () => L.db.$transaction(tx => settleReferral(tx, o.id))));
      assert.equal(await L.db.referralReward.count({ where: { referralId: row.id } }), 2);
      assert.equal(await L.db.referralEvent.count({ where: { referralId: row.id, kind: 'REWARD_GRANTED' } }), 2);

      // Parallel decisions of one pending referral (set up directly: a delivered order whose customer is then referred).
      const lateReferrer = await L.user('CUSTOMER'), late = await L.user('CUSTOMER'), lateOrder = await delivered(late, 2);
      await L.db.referral.create({ data: { referrerId: lateReferrer.id, refereeId: late.id, code: (await mine(lateReferrer)).code } });
      const outcomes = await Promise.allSettled(Array.from({ length: 6 }, () => L.db.$transaction(tx => settleReferral(tx, lateOrder.id))));
      assert.ok(outcomes.every(x => x.status === 'fulfilled'), JSON.stringify(outcomes.filter(x => x.status === 'rejected').map(x => String(x.reason))));
      assert.equal(await L.db.referralReward.count({ where: { referral: { refereeId: late.id } } }), 2, 'exactly once');
      assert.equal(await L.db.referralEvent.count({ where: { referral: { refereeId: late.id }, kind: 'REWARDED' } }), 1);

      // Credits are personal: the referrer and a stranger cannot use the referee's, and it is single use.
      const credit = rewards.find(r => r.role === 'REFEREE').promotion, other = rewards.find(r => r.role === 'REFERRER').promotion;
      const stranger = await L.user('CUSTOMER');
      assert.equal((await preview(stranger, credit.code)).reason, 'NOT_FOUND');
      assert.equal((await preview(referrer, credit.code)).reason, 'NOT_FOUND');
      assert.equal((await simple(stranger, await L.ok(stranger, '/cart'), credit.code)).body.reason, 'NOT_FOUND');
      assert.equal((await preview(customer, credit.code)).eligible, true);
      const used = await simple(customer, await L.ok(customer, '/cart'), credit.code);
      assert.equal(used.status, 201, JSON.stringify(used.body)); assert.equal(used.body.promotion.goodsDiscountPiasters, 1000, 'capped at the goods');
      assert.equal((await preview(customer, credit.code)).reason, 'LIMIT_REACHED', 'single use');
      // Staff promotion lists never show personal credits.
      assert.ok(!(await L.ok(L.admin, `/admin/promotions?regionId=${L.region.id}`)).items.some(p => p.code === credit.code));

      // The customer sees their credits, the referrer their count; neither sees the other's name or phone.
      const own = await mine(customer);
      assert.deepEqual(own.credits.map(c => [c.code, c.state, c.reason, c.amountPiasters]), [[credit.code, 'USED', 'YOU_JOINED', 1500]]);
      const theirs = await mine(referrer);
      assert.equal(theirs.referredCount, 1); assert.equal(theirs.rewardedCount, 1);
      assert.deepEqual(theirs.credits.map(c => [c.state, c.reason]), [['AVAILABLE', 'YOU_INVITED']]);
      const text = JSON.stringify(theirs);
      for (const secret of [customer.id, customer.phone, customer.displayName, o.id]) assert.ok(!text.includes(secret), 'no referee data');

      // The qualifying order is cancelled after delivery and its goods come back: the unused credit is revoked, the used
      // one is recorded as a reversal for finance, and nothing else moves.
      await L.cancel(o); const processed = await L.process(o); assert.equal(processed.status, 201, JSON.stringify(processed.body));
      for (const c of await L.db.sandboxReturnCase.findMany({ where: { orderId: o.id } })) {
        const merchant = L.merchantOf(c.branchId);
        let current = (await L.ok(merchant, `/merchant/return-cases?view=ALL`)).items.find(x => x.id === c.id);
        current = (await L.act(merchant, 'merchant', current, 'MERCHANT_APPROVED')).body;
        assert.equal(current.state, 'AWAITING_GOODS');
        assert.equal((await L.act(merchant, 'merchant', current, 'MERCHANT_RECEIVED')).body.state, 'CLOSED_RETURNED');
      }
      assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'DELIVERED', 'the delivery itself is never rewritten');
      const reversed = await referralOf(customer.id);
      assert.equal(reversed.outcome, 'REVERSED'); assert.ok(reversed.reversedAt);
      rewards = await L.db.referralReward.findMany({ where: { referralId: row.id }, include: { promotion: true } });
      assert.deepEqual(rewards.map(r => [r.role, r.status, r.promotion.status]).sort(), [['REFEREE', 'REVERSED_USED', 'ENDED'], ['REFERRER', 'REVOKED', 'ENDED']]);
      assert.equal((await L.db.referralEvent.findFirstOrThrow({ where: { referralId: row.id, kind: 'USED_REWARD_REVERSED' } })).amountPiasters, 1500);
      assert.equal((await preview(referrer, other.code)).reason, 'EXPIRED', 'a revoked credit cannot be used');
      assert.equal(await L.db.promotionRedemption.count({ where: { promotionId: credit.id, releasedAt: null } }), 1, 'the used credit stays on its order: no claw-back');
      await L.db.$transaction(tx => settleReferral(tx, o.id));
      assert.equal(await L.db.referralEvent.count({ where: { referralId: row.id, kind: 'REVERSED' } }), 1, 'reversed once');
      await assert.rejects(L.db.referralReward.update({ where: { id: rewards[0].id }, data: { status: 'GRANTED', revokedAt: null } }), /revoked once/);

      const report = (await L.ok(L.admin, `/admin/referral-campaigns?regionId=${L.region.id}`)).items.find(c => c.id === campaign.id);
      assert.equal(report.stats.rewards.granted, 4); assert.equal(report.stats.rewards.revoked, 1); assert.equal(report.stats.rewards.reversedUsed, 1);
      assert.equal(report.stats.reversed, 1); assert.equal(report.stats.notQualified, 1); assert.ok(report.stats.rewarded >= 1);
    } finally { delete process.env.REFERRAL_REWARDS_APPROVED; }
  });

  it('never rewards a flagged referral, and shows its alert to the region and to the super admin', { timeout: 120_000 }, async () => {
    process.env.REFERRAL_REWARDS_APPROVED = 'true';
    try {
      const referrer = await L.user('CUSTOMER'), customer = await referee(referrer);
      await L.ok(referrer, '/customer/addresses', 'POST', { label: 'Work', details: 'Synthetic', latitude: 27.4, longitude: 31.4 });
      await L.ok(customer, '/customer/addresses', 'POST', { label: 'Work', details: 'Synthetic', latitude: 27.40001, longitude: 31.40001 });
      await delivered(customer, 2);
      const row = await referralOf(customer.id);
      assert.deepEqual([row.outcome, row.decisionNote, row.flagged], ['NOT_QUALIFIED', 'FLAGGED', true]);
      assert.equal(await L.db.referralReward.count({ where: { referralId: row.id } }), 0);
      const regional = await L.ok(finance, `/admin/referral-alerts?regionId=${L.region.id}`);
      const alert = regional.items.find(a => a.referralId === row.id);
      assert.equal(alert.kind, 'SHARED_ADDRESS'); assert.equal(alert.regionId, L.region.id);
      assert.ok(!JSON.stringify(regional).includes(customer.phone) && !JSON.stringify(regional).includes(customer.displayName));
      assert.ok((await L.ok(superAdmin, '/admin/referral-alerts')).items.some(a => a.kind === 'BURST'), 'undecided alerts: super admin');
      assert.ok(!(await L.ok(farAdmin, `/admin/referral-alerts?regionId=${far.id}`)).items.length);
    } finally { delete process.env.REFERRAL_REWARDS_APPROVED; }
  });

  it('rate-limits code guessing per customer', async () => {
    const customer = await L.user('CUSTOMER');
    for (let i = 0; i < 10; i++) assert.equal((await attach(customer, 'ABCDEFGHJK')).status, 404);
    assert.equal((await attach(customer, 'ABCDEFGHJK')).status, 429);
  });

  it('never lets a failed settlement block a delivery or a return; the sweep settles it exactly once', { timeout: 180_000 }, async () => {
    process.env.REFERRAL_REWARDS_APPROVED = 'true';
    // A forced failure: any referral history write raises, exactly like a bug or a constraint error would.
    const breakIt = async () => {
      await L.db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION referral_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced referral failure'; END $$`);
      await L.db.$executeRawUnsafe('CREATE TRIGGER referral_test_failure BEFORE INSERT ON "ReferralEvent" FOR EACH ROW EXECUTE FUNCTION referral_test_failure()');
    };
    const fixIt = () => L.db.$executeRawUnsafe('DROP TRIGGER IF EXISTS referral_test_failure ON "ReferralEvent"');
    try {
      const referrer = await L.user('CUSTOMER'), customer = await referee(referrer);
      await breakIt();
      let o;
      try { o = await delivered(customer, 2); } finally { await fixIt(); }
      assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'DELIVERED', 'the delivery committed');
      const row = await referralOf(customer.id);
      assert.equal(row.outcome, 'PENDING', 'the failed settlement left nothing half done');
      assert.equal(await L.db.referralReward.count({ where: { referralId: row.id } }), 0);
      // The leader-locked worker tick runs the sweep.
      assert.equal(await L.app.get(DispatchService).leaderTick(), true);
      assert.equal((await referralOf(customer.id)).outcome, 'REWARDED');
      await Promise.all([sweepReferrals(L.db), sweepReferrals(L.db)]);
      assert.equal(await L.db.referralReward.count({ where: { referralId: row.id } }), 2, 'exactly once');
      assert.equal(await L.db.referralEvent.count({ where: { referralId: row.id, kind: 'REWARDED' } }), 1);

      // The same for a return: it commits, and the sweep reverses the referral once.
      await L.cancel(o); assert.equal((await L.process(o)).status, 201);
      const cases = await L.db.sandboxReturnCase.findMany({ where: { orderId: o.id } });
      await breakIt();
      try {
        for (const c of cases) {
          const merchant = L.merchantOf(c.branchId);
          let current = (await L.ok(merchant, '/merchant/return-cases?view=ALL')).items.find(x => x.id === c.id);
          current = (await L.act(merchant, 'merchant', current, 'MERCHANT_APPROVED')).body;
          const closed = await L.act(merchant, 'merchant', current, 'MERCHANT_RECEIVED');
          assert.equal(closed.status, 201); assert.equal(closed.body.state, 'CLOSED_RETURNED', 'the return committed');
        }
      } finally { await fixIt(); }
      assert.equal((await referralOf(customer.id)).outcome, 'REWARDED', 'not reversed yet');
      assert.ok(await sweepReferrals(L.db) >= 1);
      assert.equal((await referralOf(customer.id)).outcome, 'REVERSED');
      await sweepReferrals(L.db);
      assert.equal(await L.db.referralEvent.count({ where: { referralId: row.id, kind: 'REVERSED' } }), 1);
      assert.equal(await L.db.referralReward.count({ where: { referralId: row.id, status: 'REVOKED' } }), 2);
    } finally { await fixIt(); delete process.env.REFERRAL_REWARDS_APPROVED; }
  });

  it('decides on a real cash-on-delivery order: would-qualify while D13 is open, granted once when approved, replay included', { timeout: 180_000 }, async () => {
    const env = { LIVE_COD_REGIONS: L.region.id, LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6', LOGISTICS_DISPATCH_ENABLED: 'true' };
    const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
    const routing = L.app.get(RoadRouting), mock = routing.provider;
    routing.provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(x => x * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, env);
    /** The real path of test/live-cod.test.mjs: place, prepare, assign, pay each shop, hand over, deliver. */
    const liveOrder = async customer => {
      const c = await cartOf(customer, L.products.slice(0, 2));
      const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
      return L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    };
    const liveDeliver = async (o, key = randomUUID()) => {
      const r = await L.rider();
      for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
        let version = v.version;
        for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic real preparation' })).version;
      }
      await L.assign(o, r);
      for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
        const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters, evidenceReference: 'receipt-1' });
        await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
        await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: (await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } })).version });
      }
      const order = await L.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { vendorOrders: true } });
      const body = { goodsPiasters: order.vendorOrders.reduce((s, v) => s + v.itemTotalPiasters, 0), feePiasters: order.deliveryFeePiasters };
      const first = await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', body, key);
      return { r, body, key, first };
    };
    try {
      delete process.env.REFERRAL_REWARDS_APPROVED;
      const closedReferrer = await L.user('CUSTOMER'), closed = await referee(closedReferrer);
      const off = await liveOrder(closed); assert.equal(off.isSandbox, false);
      await liveDeliver(off);
      const decided = await referralOf(closed.id);
      assert.deepEqual([decided.outcome, decided.orderId, decided.qualifiedGoodsPiasters], ['WOULD_QUALIFY', off.id, 2001]);
      assert.equal(await L.db.referralReward.count({ where: { referralId: decided.id } }), 0, 'no credit while D13 is open');

      process.env.REFERRAL_REWARDS_APPROVED = 'true';
      const referrer = await L.user('CUSTOMER'), customer = await referee(referrer);
      const on = await liveOrder(customer), { r, body, key, first } = await liveDeliver(on);
      const again = await L.ok(r, `/live/rider/orders/${on.id}/delivery`, 'POST', body, key);
      assert.deepEqual(again, first, 'the delivery replays');
      await Promise.all([L.api(r, `/live/rider/orders/${on.id}/delivery`, 'POST', body, key), L.api(r, `/live/rider/orders/${on.id}/delivery`, 'POST', body, key), sweepReferrals(L.db)]);
      const row = await referralOf(customer.id);
      assert.equal(row.outcome, 'REWARDED');
      const rewards = await L.db.referralReward.findMany({ where: { referralId: row.id }, include: { promotion: true } });
      assert.deepEqual(rewards.map(x => [x.role, x.customerId, x.amountPiasters]).sort(), [['REFEREE', customer.id, 1500], ['REFERRER', referrer.id, 2500]], 'granted exactly once');
      assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: on.id, kind: 'CUSTOMER_GOODS_COLLECTION' } }), 2, 'the cash rows are the delivery\'s own, written once');
      // The customer's next real order is refused a credit until D12, and cancelling it touches nothing of the referral.
      delete process.env.PROMOTIONS_ACCOUNTING_APPROVED;
      const credit = rewards.find(x => x.role === 'REFEREE').promotion;
      const next = await cartOf(customer), quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: next.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
      assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: next.version, quoteId: quote.id, promotionCode: credit.code })).body.message, 'Promotions are not enabled for real orders');
      const plain = await L.ok(customer, '/live/orders', 'POST', { cartVersion: next.version, quoteId: quote.id });
      const part = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: plain.id } });
      await L.ok(L.merchantOf(part.branchId), `/vendor-orders/${part.id}/status`, 'PATCH', { status: 'CANCELLED', expectedVersion: part.version, reason: 'Synthetic: out of stock' });
      assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: plain.id } })).status, 'CANCELLED');
      await sweepReferrals(L.db);
      assert.equal((await referralOf(customer.id)).outcome, 'REWARDED', 'another order\'s cancellation reverses nothing');
      assert.equal(await L.db.referralReward.count({ where: { referralId: row.id, status: 'GRANTED' } }), 2);
    } finally {
      routing.provider = mock; delete process.env.REFERRAL_REWARDS_APPROVED;
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
});
