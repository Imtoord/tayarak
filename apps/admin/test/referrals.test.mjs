import assert from 'node:assert/strict';
import { it } from 'node:test';
import { campaignActions, campaignConsequence, campaignFrom, describeCampaign, parseAlerts, parseCampaigns, rewardsLine, statsLine } from '../src/app/referrals.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const stats = { decided: 4, rewarded: 1, wouldQualify: 2, notQualified: 1, reversed: 0, wouldGrantPiasters: 8000, rewards: { granted: 2, grantedPiasters: 4000, used: 1, usedPiasters: 1500, revoked: 0, reversedUsed: 0, reversedUsedPiasters: 0 } };
const row = { id: 'c1', regionId: 'r1', status: 'DRAFT', startsAt: '2026-12-01T08:00:00.000Z', endsAt: '2099-12-31T08:00:00.000Z', referrerRewardPiasters: 2500, refereeRewardPiasters: 1500, minOrderGoodsPiasters: 10000,
  rewardMinGoodsPiasters: 0, rewardValidDays: 30, version: 0, activatedAt: null, createdAt: '2026-12-01T08:00:00.000Z', createdByMe: false, stats, currency: 'EGP' };
const page = { items: [row], rewardsEnabled: false, realOrdersEnabled: false, attachOpen: true, addressRadiusMeters: 50 };
const form = { referrerReward: '25', refereeReward: '15.50', minOrder: '100', rewardMin: '', validDays: '30', startsAt: '2026-12-10T09:00', endsAt: '2026-12-20T23:30' };

it('builds the exact campaign body in piasters and Cairo time, and names the wrong field', () => {
  assert.deepEqual(campaignFrom(form, 'Launch'), { startsAt: '2026-12-10T07:00:00.000Z', endsAt: '2026-12-20T21:30:00.000Z', referrerRewardPiasters: 2500, refereeRewardPiasters: 1550, minOrderGoodsPiasters: 10000, rewardMinGoodsPiasters: 0, rewardValidDays: 30, reason: 'Launch' });
  for (const [change, label] of [[{ referrerReward: '0' }, 'zero reward'], [{ refereeReward: '1.234' }, 'three decimals'], [{ validDays: '0' }, 'no validity'], [{ validDays: '400' }, 'over a year'], [{ endsAt: '2026-12-01T09:00' }, 'ends first'], [{ startsAt: '' }, 'no start']])
    assert.throws(() => campaignFrom({ ...form, ...change }, 'x'), ApiError, label);
});

it('validates the API answers strictly', () => {
  assert.equal(parseCampaigns(page).items[0].id, 'c1');
  for (const broken of [{ ...page, rewardsEnabled: 'no' }, { ...page, items: [{ ...row, status: 'LIVE' }] }, { ...page, items: [{ ...row, stats: { ...stats, decided: -1 } }] }, { ...page, items: [{ ...row, referrerRewardPiasters: 1.5 }] }])
    assert.throws(() => parseCampaigns(broken), ApiError);
  const alert = { id: 'a1', kind: 'BURST', detail: '4 referees in 24 hours', createdAt: '2026-12-02T08:00:00.000Z', referralId: 'f1', referrerId: 'u1', refereeId: 'u2', outcome: 'PENDING', decisionNote: null, attachedAt: '2026-12-02T08:00:00.000Z', regionId: null };
  assert.equal(parseAlerts({ items: [alert] }).length, 1);
  assert.throws(() => parseAlerts({ items: [{ ...alert, kind: 'OTHER' }] }), ApiError);
});

it('mirrors the two-person rule and one active campaign per region', () => {
  assert.deepEqual(campaignActions(row, true, false), { activate: true, blocked: null, pause: false, end: true });
  assert.equal(campaignActions({ ...row, createdByMe: true }, true, false).activate, false);
  assert.match(campaignActions({ ...row, createdByMe: true }, true, false).blocked, /زميل تاني/);
  assert.match(campaignActions(row, true, true).blocked, /حملة تانية/);
  assert.deepEqual(campaignActions({ ...row, status: 'ACTIVE' }, true, false), { activate: false, blocked: null, pause: true, end: true });
  assert.deepEqual(campaignActions(row, false, false), { activate: false, blocked: null, pause: false, end: false }, 'finance reads only');
});

it('says what each step does, in Egyptian Arabic, and keeps credits apart from cash', () => {
  assert.match(describeCampaign(row), /25\.00/); assert.match(describeCampaign(row), /30 يوم/);
  assert.match(campaignConsequence('activate', row, false), /الرصيد لسه مقفول لحد قرار صاحب المشروع/);
  assert.doesNotMatch(campaignConsequence('activate', row, true), /مقفول/);
  assert.match(campaignConsequence('end', row, false), /نهائيًا/);
  assert.match(statsLine(row), /كان هيستحق 2/); assert.match(rewardsLine(row), /اتستخدم 1/);
});
