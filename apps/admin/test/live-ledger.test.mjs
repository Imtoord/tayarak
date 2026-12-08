import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ledgerCsv } from '../src/app/live-ledger.mjs';

const row = change => ({ id: 'e1', kind: 'CUSTOMER_FEE_COLLECTION', amountPiasters: 1550, currency: 'EGP', riderId: 'r1', orderId: 'o1', vendorOrderId: null, branchId: null, reversalOfId: null, actorRole: 'RIDER', evidenceReference: null, note: null, occurredAt: '2026-12-08T10:00:00.000Z', recordedAt: '2026-12-08T10:00:01.000Z', answer: null, reversedById: null, ...change });

test('the accountant CSV writes exact pounds, keeps Arabic, and neutralises formulas', () => {
  const text = ledgerCsv({ from: '2026-12-08', to: '2026-12-08', rows: [row(), row({ id: 'e2', evidenceReference: '=HYPERLINK("x")', note: 'إيصال' })] });
  assert.ok(text.startsWith('﻿'));
  const lines = text.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /"15\.50","1550"/);
  assert.match(lines[1], /"تحصيل رسوم توصيل"/);
  assert.match(lines[2], /"'=HYPERLINK\(""x""\)"/);
});
test('refuses a row whose amount is not whole positive piasters', () => {
  assert.throws(() => ledgerCsv({ from: 'a', to: 'b', rows: [row({ amountPiasters: 1.5 })] }));
});
