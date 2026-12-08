import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 3: a branch's catalog from a CSV, previewed row by row, applied only when clean; sections and descriptions.
describe('Catalog import, export, sections and descriptions', { concurrency: false }, () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 2 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('previews every row, refuses mistakes with their line, applies only a clean file, and keeps review rules', async () => {
    const [branch, other] = L.branches, shop = L.merchantOf(branch.id), base = `/branches/${branch.id}/catalog`;
    const existing = L.products.find(p => p.branchId === branch.id);
    const rows = [
      { name: 'لبن كامل', section: 'ألبان', description: 'لتر', pricePiasters: 2550, stockQuantity: '10' },
      { id: existing.id, pricePiasters: 1999, stockQuantity: '7' },
      { name: 'لبن  كامل', pricePiasters: 100 },
      { name: existing.name, pricePiasters: 100 },
      { id: 'no-such-product', pricePiasters: 100 },
      { name: 'بدون سعر' },
      { name: 'سعر غلط', pricePiasters: null },
      { name: 'عمود غريب', pricePiasters: 100, colour: 'red' },
    ];
    const preview = await L.ok(shop, `${base}/import/preview`, 'POST', { rows });
    assert.deepEqual(preview.counts, { create: 1, update: 1, unchanged: 0, refused: 6, needsReview: 1 });
    assert.deepEqual(preview.refused.map(r => r.line), [3, 4, 5, 6, 7, 8]);
    assert.match(preview.refused[0].problems.join(), /same name as line 1/);
    assert.match(preview.refused[1].problems.join(), /already in the branch/);
    assert.equal((await L.api(shop, `${base}/import`, 'POST', { rows, reason: 'x' })).status, 400, 'never a partial apply');
    assert.equal(await L.db.product.count({ where: { branchId: branch.id, name: 'لبن كامل' } }), 0);

    assert.equal((await L.api(L.merchantOf(other.id), `${base}/import/preview`, 'POST', { rows: rows.slice(0, 1) })).status, 404, 'another shop');
    const clean = rows.slice(0, 2), key = 'catalog-import-1';
    const done = await L.ok(shop, `${base}/import`, 'POST', { rows: clean, reason: 'Synthetic weekly prices' }, key);
    assert.deepEqual(await L.ok(shop, `${base}/import`, 'POST', { rows: clean, reason: 'Synthetic weekly prices' }, key), done, 'a double tap replays');
    const made = await L.db.product.findFirstOrThrow({ where: { branchId: branch.id, name: 'لبن كامل' } });
    assert.equal(made.isApproved, false, 'a merchant product waits for review'); assert.equal(made.section, 'ألبان'); assert.equal(made.pricePiasters, 2550);
    const changed = await L.db.product.findUniqueOrThrow({ where: { id: existing.id } });
    assert.equal(changed.pricePiasters, 1999); assert.equal(changed.stockQuantity, 7); assert.equal(changed.isApproved, true, 'a price change keeps the approval');
    assert.equal(await L.db.auditLog.count({ where: { entityId: branch.id, action: 'CATALOG_IMPORTED' } }), 1);

    const exported = await L.ok(shop, `${base}/export`);
    assert.ok(exported.rows.some(r => r.id === made.id && r.section === 'ألبان' && r.description === 'لتر'));
  });

  it('shows the section and description to customers, and a merchant text change goes back to review', async () => {
    const branch = L.branches[0], shop = L.merchantOf(branch.id), product = L.products.find(p => p.branchId === branch.id);
    const current = await L.db.product.findUniqueOrThrow({ where: { id: product.id } });
    const updated = await L.ok(shop, `/products/${product.id}`, 'PATCH', { section: 'مخبوزات', description: 'طازة كل يوم', expectedVersion: current.version, reason: 'Synthetic' });
    assert.equal(updated.section, 'مخبوزات'); assert.equal(updated.isApproved, false);
    await L.db.product.update({ where: { id: product.id }, data: { isApproved: true } });
    const customer = await L.user('CUSTOMER');
    const shown = (await L.ok(customer, `/branches/${branch.id}/products`)).find(p => p.id === product.id);
    assert.equal(shown.section, 'مخبوزات'); assert.equal(shown.description, 'طازة كل يوم');
    assert.equal((await L.api(shop, `/products/${product.id}`, 'PATCH', { section: 'x'.repeat(61), expectedVersion: updated.version, reason: 'x' })).status, 400);
  });
});
