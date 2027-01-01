import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { asPharmacy, openRecoveryLab } from './recovery-fixture.mjs';

// Phase 3: a branch's catalog from a CSV, previewed row by row, applied only when clean; sections and descriptions.
describe('Catalog import, export, sections and descriptions', { concurrency: false }, () => {
  let L;
  // `http: true`: the body limits of the real server (http.ts) are part of what is tested here.
  before(async () => { L = await openRecoveryLab({ vendors: 2, http: true }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('previews every row, refuses mistakes with their line, applies only a clean file, and shows it at once', async () => {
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
    assert.deepEqual(preview.counts, { create: 1, update: 1, unchanged: 0, refused: 6, needsReview: 0 });
    assert.deepEqual(preview.refused.map(r => r.line), [3, 4, 5, 6, 7, 8]);
    assert.match(preview.refused[0].problems.join(), /same name as line 1/);
    assert.match(preview.refused[1].problems.join(), /already in the branch/);
    // The portal says each reason in the person's language, so it gets a code with its numbers, not only our English.
    assert.deepEqual(preview.refused.map(r => r.reasons), [[{ code: 'SAME_NAME', line: 1 }], [{ code: 'SAME_NAME', line: 2 }, { code: 'ALREADY_THERE' }], [{ code: 'NOT_IN_BRANCH' }, { code: 'NAME', max: 200 }], [{ code: 'PRICE_MISSING' }],
      [{ code: 'NUMBER', field: 'pricePiasters', max: 100_000_000 }, { code: 'PRICE_MISSING' }], [{ code: 'UNKNOWN_COLUMN', field: 'colour' }]]);
    assert.ok(preview.refused.every(r => r.reasons.length === r.problems.length));
    assert.equal((await L.api(shop, `${base}/import`, 'POST', { rows, reason: 'x' })).status, 400, 'never a partial apply');
    assert.equal(await L.db.product.count({ where: { branchId: branch.id, name: 'لبن كامل' } }), 0);

    assert.equal((await L.api(L.merchantOf(other.id), `${base}/import/preview`, 'POST', { rows: rows.slice(0, 1) })).status, 404, 'another shop');
    const clean = rows.slice(0, 2), key = 'catalog-import-1';
    const done = await L.ok(shop, `${base}/import`, 'POST', { rows: clean, reason: 'Synthetic weekly prices' }, key);
    assert.deepEqual(await L.ok(shop, `${base}/import`, 'POST', { rows: clean, reason: 'Synthetic weekly prices' }, key), done, 'a double tap replays');
    const made = await L.db.product.findFirstOrThrow({ where: { branchId: branch.id, name: 'لبن كامل' } });
    assert.equal(made.isApproved, true, 'what a shop adds shows at once'); assert.deepEqual([made.weightGrams, made.volumeCm3, made.cargoClass], [1000, 1500, 'GENERAL'], 'the file has no weight, and an order needs one'); assert.equal(made.section, 'ألبان'); assert.equal(made.pricePiasters, 2550);
    const changed = await L.db.product.findUniqueOrThrow({ where: { id: existing.id } });
    assert.equal(changed.pricePiasters, 1999); assert.equal(changed.stockQuantity, 7); assert.equal(changed.isApproved, true, 'a price change keeps the approval');
    assert.equal(await L.db.auditLog.count({ where: { entityId: branch.id, action: 'CATALOG_IMPORTED' } }), 1);

    const exported = await L.ok(shop, `${base}/export`);
    assert.ok(exported.rows.some(r => r.id === made.id && r.section === 'ألبان' && r.description === 'لتر'));
  });

  it('takes a whole menu of 500 products, while every other route keeps the 100 KB limit', async () => {
    const branch = L.branches[1], shop = L.merchantOf(branch.id), base = `/branches/${branch.id}/catalog`;
    const rows = Array.from({ length: 500 }, (_, i) => ({ name: `كشري وسط بالتقلية رقم ${i}`, section: 'أطباق رئيسية', description: 'رز ومكرونة وعدس وحمص وصلصة، ومعاهم دقة وشطة وتقلية زيادة', pricePiasters: 3000 + i, stockQuantity: '100', isAvailable: 'نعم' }));
    assert.ok(Buffer.byteLength(JSON.stringify({ rows })) > 120_000, 'larger than the usual limit');
    const preview = await L.api(shop, `${base}/import/preview`, 'POST', { rows });
    assert.equal(preview.status, 201, JSON.stringify(preview.body).slice(0, 200)); assert.equal(preview.body.counts.create, 500);
    assert.equal((await L.api(shop, `${base}/import`, 'POST', { rows, reason: 'Synthetic full menu' })).status, 201);
    assert.equal(await L.db.product.count({ where: { branchId: branch.id, section: 'أطباق رئيسية' } }), 500);

    const large = 'ع'.repeat(60_000);
    for (const path of [`/branches/${branch.id}/products`, '/vendors', `${base}/import-of-something-else`]) assert.equal((await L.api(shop, path, 'POST', { name: large })).status, 413, path);
    assert.equal((await L.api(shop, `${base}/import/preview`, 'POST', { rows: [{ name: 'ع'.repeat(500_001) }] })).status, 413, 'still a limit, the one of deploy/Caddyfile');
    assert.equal((await L.api(null, `${base}/import/preview`, 'POST', { rows })).status, 401, 'nobody without a session');
  });

  it('keeps a pharmacy waiting for staff: new products, new words and a file', async () => {
    const branch = L.branches[0], shop = L.merchantOf(branch.id), product = await L.db.product.create({ data: { branchId: branch.id, name: 'Synthetic pharmacy item', pricePiasters: 100, stockQuantity: 1, isApproved: true } });
    await asPharmacy(L, branch.id, async () => {
      const made = await L.ok(shop, `/branches/${branch.id}/products`, 'POST', { name: 'Synthetic new pharmacy item', pricePiasters: 100, stockQuantity: 1, reason: 'Synthetic' });
      assert.equal(made.isApproved, false);
      const edit = (changes, expectedVersion) => L.ok(shop, `/products/${product.id}`, 'PATCH', { ...changes, expectedVersion, reason: 'Synthetic' });
      assert.equal((await edit({ pricePiasters: 200 }, 0)).isApproved, true, 'a price needs no review'); assert.equal((await edit({ name: 'Synthetic other words' }, 1)).isApproved, false);
      await L.db.product.update({ where: { id: product.id }, data: { isApproved: true } });
      const groups = [{ kind: 'ADDONS', name: 'Synthetic', minChoices: 0, maxChoices: 1, options: [{ name: 'Synthetic', pricePiasters: 1, isAvailable: true }] }];
      assert.equal((await L.ok(shop, `/products/${product.id}/options`, 'PUT', { groups, expectedVersion: 2, reason: 'Synthetic' })).isApproved, false);
      const rows = [{ name: 'Synthetic pharmacy file', pricePiasters: 100 }], base = `/branches/${branch.id}/catalog/import`;
      assert.equal((await L.ok(shop, `${base}/preview`, 'POST', { rows })).counts.needsReview, 1); await L.ok(shop, base, 'POST', { rows, reason: 'Synthetic' });
      assert.equal((await L.db.product.findFirstOrThrow({ where: { branchId: branch.id, name: rows[0].name } })).isApproved, false);
    });
  });

  it('shows the section and description to customers, and a change by the shop shows at once', async () => {
    const branch = L.branches[0], shop = L.merchantOf(branch.id), product = L.products.find(p => p.branchId === branch.id);
    const current = await L.db.product.findUniqueOrThrow({ where: { id: product.id } });
    const updated = await L.ok(shop, `/products/${product.id}`, 'PATCH', { section: 'مخبوزات', description: 'طازة كل يوم', expectedVersion: current.version, reason: 'Synthetic' });
    assert.equal(updated.section, 'مخبوزات'); assert.equal(updated.isApproved, true);
    const customer = await L.user('CUSTOMER');
    const shown = (await L.ok(customer, `/branches/${branch.id}/products`)).find(p => p.id === product.id);
    assert.equal(shown.section, 'مخبوزات'); assert.equal(shown.description, 'طازة كل يوم');
    assert.equal((await L.api(shop, `/products/${product.id}`, 'PATCH', { section: 'x'.repeat(61), expectedVersion: updated.version, reason: 'x' })).status, 400);
  });
});
