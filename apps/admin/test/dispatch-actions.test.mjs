import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dispatchActions } from '../src/app/dispatch-actions.mjs';

const now = Date.parse('2026-12-12T08:00:00Z'), past = '2026-12-12T07:59:00Z', later = '2026-12-12T08:01:00Z';
const job = (state, offers = [], isSandbox = false) => ({ state, offers, order: { isSandbox } });

it('lets staff restart or hand-offer a real order whose offer expired (1.0.0 QA B1)', () => {
  const expired = dispatchActions(job('ADMIN', [{ state: 'EXPIRED', expiresAt: past }]), now);
  assert.deepEqual(expired, { openOffers: false, canSearch: true, searchLabel: 'ابدأ البحث التلقائي من جديد', canOffer: true, real: true });
  assert.equal(dispatchActions(job('ADMIN'), now).searchLabel, 'دوّر على مندوب تلقائي');
  assert.equal(dispatchActions(job('GROUP', [{ state: 'EXPIRED', expiresAt: past }], true), now).canOffer, true, 'sandbox the same');
});
it('does not restart a search while offers are open, but staff may still offer it to one Rider; never on a closed job', () => {
  const waiting = dispatchActions(job('GROUP', [{ state: 'OFFERED', expiresAt: later }]), now);
  assert.equal(waiting.openOffers, true); assert.equal(waiting.canSearch, false); assert.equal(waiting.canOffer, true, 'open offers last up to an hour; staff\'s choice replaces them');
  assert.equal(dispatchActions(job('ADMIN', [{ state: 'OFFERED', expiresAt: past }]), now).canOffer, true, 'an offer past its time is not open');
  for (const state of ['ASSIGNED', 'FROZEN', 'COMPLETED']) { const a = dispatchActions(job(state), now); assert.equal(a.canSearch || a.canOffer, false); }
});
