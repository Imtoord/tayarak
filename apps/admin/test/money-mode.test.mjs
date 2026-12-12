import assert from 'node:assert/strict';
import { it } from 'node:test';
import { moneyMode } from '../src/app/money-mode.mjs';

it('shows the real money state of the regions instead of always "demo" (1.0.0 QA B12)', () => {
  assert.equal(moneyMode([]).tone, 'unknown'); assert.equal(moneyMode([null, {}]).label, null);
  assert.deepEqual(moneyMode([{ liveCashOnDelivery: false, paused: false }]), { tone: 'demo', label: 'تجريبي • مفيش فلوس حقيقية', count: 0 });
  assert.deepEqual(moneyMode([{ liveCashOnDelivery: true, paused: false }, { liveCashOnDelivery: false }, { liveCashOnDelivery: true, paused: true }]), { tone: 'live', label: 'طلبات حقيقية بالكاش شغالة في {count} منطقة', count: 1 });
  assert.equal(moneyMode([{ liveCashOnDelivery: true, paused: true }]).tone, 'paused');
});
