import assert from 'node:assert/strict';
import { it } from 'node:test';
import { moneyMode, readStatuses } from '../src/app/money-mode.mjs';

it('shows the real money state of the regions instead of always "demo" (1.0.0 QA B12)', () => {
  assert.equal(moneyMode([]).tone, 'unknown'); assert.equal(moneyMode([null, {}]).label, null);
  assert.deepEqual(moneyMode([{ liveCashOnDelivery: false, paused: false }]), { tone: 'demo', label: 'تجريبي • مفيش فلوس حقيقية', count: 0 });
  assert.deepEqual(moneyMode([{ liveCashOnDelivery: true, paused: false }, { liveCashOnDelivery: false }, { liveCashOnDelivery: true, paused: true }]), { tone: 'live', label: 'طلبات حقيقية بالكاش شغالة في {count} منطقة', count: 1 });
  assert.equal(moneyMode([{ liveCashOnDelivery: true, paused: true }]).tone, 'paused');
});

it('asks every region, ten at a time, and says «no real money» only when each one answered', async () => {
  let running = 0, most = 0; const regions = Array.from({ length: 34 }, (_, index) => index);
  const read = async region => { running++; most = Math.max(most, running); await new Promise(done => setTimeout(done, 1)); running--; if (region === 5) throw new Error('offline'); return { liveCashOnDelivery: region === 33, paused: false }; };
  const statuses = await readStatuses(regions, read);
  assert.equal(statuses.length, 34); assert.equal(statuses[5], null); assert.equal(most, 10);
  assert.deepEqual(moneyMode(statuses).tone, 'live', 'the last region counts');
  assert.equal(moneyMode(statuses.slice(0, 33)).tone, 'unknown', 'one region did not answer');
  assert.equal((await readStatuses(regions, read, () => false)).length, 0);
});
