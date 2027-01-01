import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { after, before, describe, it } from 'node:test';

// Pictures go to the bucket in this file. The bucket itself is a MemoryStore put in place after the app starts.
const publicUrl = 'https://media.test.example';
Object.assign(process.env, { MEDIA_STORAGE: 'r2', R2_ENDPOINT: 'http://127.0.0.1:9', R2_BUCKET: 'tayarak-test', R2_ACCESS_KEY_ID: 'a'.repeat(32), R2_SECRET_ACCESS_KEY: 'b'.repeat(43), R2_PUBLIC_URL: publicUrl });
const { asPharmacy, openRecoveryLab } = await import('./recovery-fixture.mjs');
const { sign, S3Store, MemoryStore, StoreError, encodeKey } = await import('../dist/media/s3.js');
const { mediaProblems, publicObjectUrl } = await import('../dist/media/media-config.js');
const { makeThumbnail } = await import('../dist/media/thumbnail.js');
const { MediaService, smallCopy } = await import('../dist/media/media.js');
const { cleanJpeg } = await import('../dist/commerce/jpeg.js');

const picture = name => readFileSync(new URL(`../scripts/demo-pictures/${name}.jpg`, import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');

describe('Signing for the bucket (AWS Signature Version 4)', () => {
  // The two worked examples of the Amazon S3 API reference ("Examples: Signature Calculations in AWS Signature Version 4").
  const example = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 's3', at: new Date('2013-05-24T00:00:00Z') };
  it('matches the GET Object example', () => {
    const headers = sign({ ...example, method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), headers: { Range: 'bytes=0-9' }, payloadHash: sha('') });
    assert.equal(headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });
  it('matches the PUT Object example, with a key that needs encoding', () => {
    const body = 'Welcome to Amazon S3.';
    const headers = sign({ ...example, method: 'PUT', url: new URL(`https://examplebucket.s3.amazonaws.com/${encodeKey('test$file.text')}`), headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, payloadHash: sha(body) });
    assert.equal(headers['x-amz-content-sha256'], '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072');
    assert.equal(headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class,Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
  });
});

describe('The S3 client', () => {
  let server, seen = [], answer = () => [200, {}];
  before(async () => {
    server = createServer((req, res) => { const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => { seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); const [status, headers] = answer(req); res.writeHead(status, headers); res.end(); }); });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
  });
  after(() => server?.close());
  const store = () => new S3Store({ endpoint: `http://127.0.0.1:${server.address().port}`, bucket: 'tayarak', accessKeyId: 'AKIDEXAMPLE1234567', secretAccessKey: 'x'.repeat(40), publicUrl });

  it('puts with the type, cache rule and a signature over the exact content', async () => {
    seen = []; answer = () => [200, {}];
    const body = picture('milk'); await store().put('products/abc/full.jpg', body, 'image/jpeg', 'public, max-age=31536000, immutable');
    const [r] = seen; assert.equal(r.method, 'PUT'); assert.equal(r.url, '/tayarak/products/abc/full.jpg'); assert.ok(r.body.equals(body));
    assert.equal(r.headers['content-type'], 'image/jpeg'); assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable'); assert.equal(r.headers['x-amz-content-sha256'], sha(body));
    assert.match(r.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE1234567\/\d{8}\/auto\/s3\/aws4_request,SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date,Signature=[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(r.headers).includes('x'.repeat(40)), 'the secret never travels');
  });
  it('reads sizes, treats missing as missing, and reports failures by status only', async () => {
    answer = req => req.method === 'HEAD' && req.url.endsWith('/there.jpg') ? [200, { 'content-length': '1234' }] : req.method === 'PUT' ? [500, {}] : [404, {}];
    assert.equal(await store().head('there.jpg'), 1234); assert.equal(await store().head('gone.jpg'), null);
    await store().delete('gone.jpg'); // already gone counts as deleted
    await assert.rejects(store().put('x.jpg', Buffer.from('x'), 'image/jpeg', 'no-store'), error => error instanceof StoreError && error.status === 500 && error.operation === 'put');
  });
});

describe('Settings', () => {
  const good = { MEDIA_STORAGE: 'r2', R2_ENDPOINT: 'https://184cc978210a369d38f4c57a6ecdc295.r2.cloudflarestorage.com', R2_BUCKET: 'tayarak', R2_ACCESS_KEY_ID: '16eb6ac7f4cb68d4619174ccca65b5f1', R2_SECRET_ACCESS_KEY: 'c'.repeat(64), R2_PUBLIC_URL: 'https://pub-11b1589a934a4d90862c0abc5c839830.r2.dev' };
  it('needs nothing in db mode and everything in r2 mode, naming settings but never values', () => {
    assert.deepEqual(mediaProblems({}), []); assert.deepEqual(mediaProblems({ MEDIA_STORAGE: 'db' }), []); assert.deepEqual(mediaProblems(good), []);
    assert.deepEqual(mediaProblems({ MEDIA_STORAGE: 's3' }), ['MEDIA_STORAGE must be one of db, r2']);
    const problems = mediaProblems({ ...good, R2_SECRET_ACCESS_KEY: '', R2_PUBLIC_URL: 'http://pub.r2.dev', R2_ENDPOINT: 'https://x.r2.cloudflarestorage.com/tayarak', R2_BUCKET: 'Tayarak_1' });
    assert.equal(problems.length, 4); assert.ok(problems.every(p => /^R2_[A-Z_]+ must/.test(p)));
    assert.ok(mediaProblems({ ...good, R2_ENDPOINT: 'http://127.0.0.1:9000' }).length, 'a plain-http bucket only in tests');
    assert.deepEqual(mediaProblems({ ...good, NODE_ENV: 'test', R2_ENDPOINT: 'http://127.0.0.1:9000' }), []);
  });
  it('builds public addresses only in r2 mode', () => {
    assert.equal(publicObjectUrl('products/a/full.jpg', { ...good, R2_PUBLIC_URL: 'https://media.example/' }), 'https://media.example/products/a/full.jpg');
    assert.equal(publicObjectUrl('products/a/full.jpg', { ...good, MEDIA_STORAGE: 'db' }), null);
  });
});

describe('Small copies', () => {
  it('are at most 480 pixels a side, much lighter, and still a clean JPEG of the same shape', () => {
    for (const name of ['bread', 'milk', 'vegetables', 'box']) {
      const full = picture(name), small = makeThumbnail(full);
      assert.deepEqual([small.width, small.height], [480, 480]); assert.ok(smallCopy(full).length <= full.length, `${name}: never heavier than the picture itself`);
      assert.deepEqual([cleanJpeg(small.bytes).width, cleanJpeg(small.bytes).height], [480, 480]);
    }
  });
  it('cut a phone-sized picture, as the portal sends it, to a fraction', async () => {
    const { encode } = (await import('jpeg-js')).default, side = 1200, data = Buffer.alloc(side * side * 4);
    // A photo-like drawing: soft light, shapes and grain, at the portal's quality.
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) { const at = (y * side + x) * 4, grain = (x * 7919 + y * 104729) % 23; data[at] = (x / 5 + grain + (Math.hypot(x - 600, y - 500) < 300 ? 90 : 0)) & 255; data[at + 1] = (y / 5 + grain * 2) & 255; data[at + 2] = ((x + y) / 10 + grain) & 255; data[at + 3] = 255; }
    const full = Buffer.from(encode({ data, width: side, height: side }, 86).data), small = makeThumbnail(full);
    assert.deepEqual([small.width, small.height], [480, 480]); assert.ok(small.bytes.length < full.length / 5, `${small.bytes.length} of ${full.length}`);
  });
  it('keep a picture that is already small at its size', () => {
    const small = makeThumbnail(makeThumbnail(picture('milk')).bytes); assert.deepEqual([small.width, small.height], [480, 480]);
  });
  it('refuse what does not decode instead of guessing', () => { assert.throws(() => makeThumbnail(Buffer.from('not a picture'))); });
});

describe('Product pictures in the bucket', { concurrency: false }, () => {
  let L, base, media, bucket;
  const tokens = new Map();
  async function session(actor) {
    if (!tokens.has(actor.id)) { const { hashToken } = await import('../dist/identity/password.js'), token = randomBytes(32).toString('base64url'); await L.db.authSession.create({ data: { userId: actor.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } }); tokens.set(actor.id, token); }
    return tokens.get(actor.id);
  }
  const send = async (actor, productId, body) => { const r = await fetch(`${base}/api/products/${productId}/image`, { method: 'POST', headers: { Authorization: `Bearer ${await session(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body }); return r.json(); };
  const get = async (path, actor) => { const r = await fetch(`${base}/api/${path}`, { redirect: 'manual', headers: actor ? { Authorization: `Bearer ${await session(actor)}` } : {} }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
  const review = (id, approve = true) => L.api(L.admin, `/product-images/${id}/review`, 'POST', { approve, reason: approve ? 'Clear picture' : 'Blurred picture' }, randomUUID());
  const listed = async (actor, product) => (await L.ok(actor, `/branches/${product.branchId}/products`)).find(row => row.id === product.id);
  const row = id => L.db.productImage.findUniqueOrThrow({ where: { id } });

  before(async () => { L = await openRecoveryLab({ vendors: 2 }); base = await L.app.getUrl(); media = L.app.get(MediaService); bucket = new MemoryStore(); media.store = bucket; }, { timeout: 180_000 });
  after(() => L?.close());

  it('makes the small copy at approval and serves it from the database until the bucket has it', async () => {
    const [product] = L.products, o = await L.order(1), sent = await asPharmacy(L, product.branchId, () => send(L.merchants[0], product.id, picture('bread')));
    assert.equal((await row(sent.id)).smallBytes, null, 'nothing is made for a picture nobody approved');
    assert.equal((await review(sent.id)).status, 200);
    const approved = await row(sent.id); assert.ok(approved.smallBytes && approved.bytes && approved.smallBytes.length <= approved.bytes.length); assert.equal(approved.storedAt, null);
    const shown = await listed(o.customer, product); assert.deepEqual([shown.imageId, shown.imageUrl, shown.thumbUrl], [sent.id, `product-images/${sent.id}`, `product-images/${sent.id}?size=small`]);
    const small = await get(`product-images/${sent.id}?size=small`), full = await get(`product-images/${sent.id}`);
    assert.equal(small.status, 200); assert.ok(small.bytes.equals(Buffer.from(approved.smallBytes))); assert.ok(full.bytes.equals(Buffer.from(approved.bytes)));
    assert.equal((await get(`product-images/${sent.id}?size=huge`)).status, 400); assert.equal((await get(`product-images/${sent.id}?size=small&x=1`)).status, 400);
    assert.equal(bucket.objects.size, 0, 'the worker has not run yet');
  });

  it('moves approved pictures to the bucket, drops the database copy, and redirects there', async () => {
    const [product] = L.products, o = await L.order(1), { imageId } = await listed(o.customer, product);
    const before = await row(imageId), result = await media.sweep();
    assert.ok(result.stored >= 1 && result.failed === 0, JSON.stringify(result));
    const after = await row(imageId); assert.ok(after.storedAt); assert.equal(after.bytes, null); assert.equal(after.smallBytes, null);
    const full = bucket.objects.get(`products/${imageId}/full.jpg`), small = bucket.objects.get(`products/${imageId}/small.jpg`);
    assert.ok(full.body.equals(Buffer.from(before.bytes)) && small.body.equals(Buffer.from(before.smallBytes)));
    for (const object of [full, small]) assert.deepEqual([object.contentType, object.cacheControl], ['image/jpeg', 'public, max-age=31536000, immutable']);
    const shown = await listed(o.customer, product); assert.deepEqual([shown.imageUrl, shown.thumbUrl], [`${publicUrl}/products/${imageId}/full.jpg`, `${publicUrl}/products/${imageId}/small.jpg`]);
    let cart = await L.ok(o.customer, '/cart', 'POST', { regionId: L.region.id }); cart = await L.ok(o.customer, `/cart/items/${product.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    assert.equal(cart.items[0].thumbUrl, `${publicUrl}/products/${imageId}/small.jpg`);
    const old = await get(`product-images/${imageId}`); assert.equal(old.status, 302); assert.equal(old.headers.get('location'), `${publicUrl}/products/${imageId}/full.jpg`); assert.equal(old.headers.get('cache-control'), 'public, max-age=86400');
    assert.equal((await get(`product-images/${imageId}?size=small`)).headers.get('location'), `${publicUrl}/products/${imageId}/small.jpg`);
    const preview = await get(`product-images/${imageId}/preview`, L.merchants[0]); assert.equal(preview.status, 302); assert.equal(preview.headers.get('cache-control'), 'no-store');
    assert.equal((await get(`product-images/${imageId}/preview`, L.merchants[1])).status, 404);
    assert.equal((await media.sweep()).stored, 0, 'nothing is stored twice');
  });

  it('never puts a picture that waits for review in the bucket', async () => {
    const product = L.products[1], sent = await asPharmacy(L, product.branchId, () => send(L.merchants[1], product.id, picture('milk')));
    await media.sweep(); assert.ok(![...bucket.objects.keys()].some(key => key.includes(sent.id)));
    assert.equal((await row(sent.id)).storedAt, null);
    await review(sent.id, false); await media.sweep(); assert.ok(![...bucket.objects.keys()].some(key => key.includes(sent.id)));
  });

  it('keeps the database copy when the bucket fails or stores something else', async () => {
    const product = L.products[1], sent = await send(L.admin, product.id, picture('vegetables'));
    bucket.failing = true; const failed = await media.sweep(); bucket.failing = false;
    assert.ok(failed.failed >= 1); assert.ok((await row(sent.id)).bytes, 'still served from the database'); assert.equal((await get(`product-images/${sent.id}`)).status, 200);
    const realHead = bucket.head; bucket.head = async () => 7; const short = await media.sweep(); bucket.head = realHead;
    assert.ok(short.failed >= 1); assert.equal((await row(sent.id)).storedAt, null);
    assert.ok((await media.sweep()).stored >= 1); assert.equal((await get(`product-images/${sent.id}`)).status, 302);
  });

  it('deletes the bucket copies of removed and replaced pictures', async () => {
    const product = L.products[1], { imageId } = await listed(L.merchants[1], product); assert.ok((await row(imageId)).storedAt);
    const next = await send(L.admin, product.id, picture('box')); // replaces the approved one at once
    assert.equal((await row(imageId)).status, 'REMOVED');
    const result = await media.sweep(); assert.ok(result.unstored >= 1 && result.stored >= 1, JSON.stringify(result));
    assert.equal((await row(imageId)).storedAt, null); assert.ok(!bucket.objects.has(`products/${imageId}/full.jpg`) && !bucket.objects.has(`products/${imageId}/small.jpg`));
    assert.equal((await get(`product-images/${imageId}`)).status, 404);
    assert.equal((await L.api(L.merchants[1], `/products/${product.id}/image`, 'DELETE', { reason: 'Old package' }, randomUUID())).status, 200);
    await media.sweep(); assert.ok(![...bucket.objects.keys()].some(key => key.includes(next.id))); assert.equal((await row(next.id)).storedAt, null);
  });

  it('takes a picture removed during its upload back out of the bucket', async () => {
    const product = L.products[0], sent = await send(L.admin, product.id, picture('milk')), realPut = bucket.put.bind(bucket);
    bucket.put = async (key, ...rest) => { await realPut(key, ...rest); if (key.endsWith('small.jpg')) await L.db.productImage.update({ where: { id: sent.id }, data: { status: 'REMOVED', bytes: null, smallBytes: null } }); };
    try { await media.sweep(); } finally { bucket.put = realPut; }
    assert.ok(![...bucket.objects.keys()].some(key => key.includes(sent.id))); assert.equal((await row(sent.id)).storedAt, null);
  });

  it('two workers moving the same picture at once (the API and the worker both run one) leave it in the bucket', async () => {
    const sent = await send(L.admin, L.products[0].id, picture('milk')), second = new MediaService(L.db); second.store = bucket;
    // Both have read the picture and uploaded it before either records that it is stored.
    const realPut = bucket.put.bind(bucket); let waiting = 0, go; const both = new Promise(done => { go = done; });
    bucket.put = async (key, ...rest) => { await realPut(key, ...rest); if (key.includes(sent.id) && key.endsWith('small.jpg')) { if (++waiting === 2) go(); await both; } };
    let results;
    try { results = await Promise.all([media.sweep(), second.sweep()]); } finally { bucket.put = realPut; }
    assert.equal(waiting, 2, 'the race really happened'); assert.equal(results[0].failed + results[1].failed, 0);
    const kept = await row(sent.id); assert.ok(kept.storedAt); assert.equal(kept.bytes, null);
    for (const size of ['full', 'small']) assert.ok(bucket.objects.has(`products/${sent.id}/${size}.jpg`), `${size} is the only copy left`);
  });
  it('gives older pictures their small copy and moves them too', async () => {
    const product = L.products[0], full = cleanJpeg(picture('bread'));
    await L.db.productImage.updateMany({ where: { productId: product.id, status: 'APPROVED' }, data: { status: 'REMOVED', bytes: null, smallBytes: null } });
    const old = await L.db.productImage.create({ data: { productId: product.id, status: 'APPROVED', bytes: new Uint8Array(full.bytes), width: full.width, height: full.height, sha256: sha(full.bytes), uploadedById: L.admin.id, reviewedById: L.admin.id, reviewedAt: new Date() } });
    const store = media.store; media.store = null; // db mode: only the small copy
    try { assert.ok((await media.sweep()).thumbnails >= 1); } finally { media.store = store; }
    const made = await row(old.id); assert.ok(made.smallBytes && made.storedAt === null);
    await media.sweep(); assert.ok((await row(old.id)).storedAt); assert.ok(bucket.objects.has(`products/${old.id}/small.jpg`));
  });

  it('moves shop logos the same way, under their own keys', async () => {
    const vendorId = (await L.db.vendorBranch.findUniqueOrThrow({ where: { id: L.branches[0].id } })).vendorId;
    const r = await fetch(`${base}/api/vendors/${vendorId}/images/logo`, { method: 'POST', headers: { Authorization: `Bearer ${await session(L.admin)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: picture('milk') });
    const logo = await r.json(); assert.equal(logo.status, 'APPROVED');
    // The operator's count (runbooks/media.md) covers every table the worker moves, not only product photos.
    const status = async () => { const { stdout } = await promisify(execFile)(process.execPath, ['scripts/media.mjs', 'status'], { env: { ...process.env, DATABASE_URL: L.lab.databaseUrl }, windowsHide: true }); return Object.fromEntries([...stdout.matchAll(/^(\w+) +(\{.*\})$/gm)].map(m => [m[1], JSON.parse(m[2])])); };
    const moves = [...readFileSync(new URL('../src/media/media.ts', import.meta.url), 'utf8').matchAll(/\{ name: '(\w+)', key:/g)].map(m => m[1]);
    const waiting = await status(); assert.ok(moves.includes('ShopImage')); assert.deepEqual(Object.keys(waiting), moves); assert.deepEqual([waiting.ShopImage.onlyInDatabase, waiting.ShopImage.inBucket], [1, 0]);
    assert.ok((await media.sweep()).stored >= 1);
    const moved = await status(); assert.deepEqual([moved.ShopImage.onlyInDatabase, moved.ShopImage.inBucket], [0, 1]);
    assert.ok(bucket.objects.has(`shops/${logo.id}/full.jpg`) && bucket.objects.has(`shops/${logo.id}/small.jpg`));
    const o = await L.order(1), shop = (await L.ok(o.customer, `/catalog/branches?regionId=${L.region.id}`)).find(row => row.id === L.branches[0].id);
    assert.equal(shop.vendor.logo.thumbUrl, `${publicUrl}/shops/${logo.id}/small.jpg`);
    assert.equal((await get(`shop-images/${logo.id}`)).headers.get('location'), `${publicUrl}/shops/${logo.id}/full.jpg`);
    await L.api(L.admin, `/vendors/${vendorId}/images/logo`, 'DELETE', { reason: 'Old brand' }, randomUUID()); await media.sweep();
    assert.ok(!bucket.objects.has(`shops/${logo.id}/full.jpg`));
  });

  it('keeps the database rules: nothing waiting is marked stored, nothing refused keeps content', async () => {
    const [product] = L.products, sent = await asPharmacy(L, product.branchId, () => send(L.merchants[0], product.id, picture('box')));
    await assert.rejects(L.db.productImage.update({ where: { id: sent.id }, data: { storedAt: new Date() } }));
    await assert.rejects(L.db.productImage.update({ where: { id: sent.id }, data: { smallBytes: new Uint8Array(cleanJpeg(picture('milk')).bytes) } }));
    await assert.rejects(L.db.productImage.update({ where: { id: sent.id }, data: { status: 'REJECTED', bytes: null, reviewedById: L.admin.id, reviewedAt: new Date(), smallBytes: new Uint8Array(500) } }));
    await assert.rejects(L.db.productImage.update({ where: { id: sent.id }, data: { status: 'APPROVED', bytes: null, reviewedById: L.admin.id, reviewedAt: new Date() } }), 'an approved picture is somewhere');
  });
});
