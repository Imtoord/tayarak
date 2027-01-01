// Operator CLI for the picture bucket (docs/production/runbooks/media.md). Reads the same settings as the API.
//   node scripts/media.mjs check    put, read back, fetch publicly and delete one small test object
//   node scripts/media.mjs status   for product photos, shop logos and covers, home banners and clinic pictures: how many approved ones are
//                                   still only in the database, and how many in the bucket
//   node scripts/media.mjs move     run the media worker's rounds until nothing is left to move (the API does the same
//                                   every 30 seconds; this only makes it happen now)
// It never prints a secret: problems name settings, and storage errors give only the HTTP status.
import '../dist/env.js';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { mediaMode, mediaProblems, r2Settings } from '../dist/media/media-config.js';
import { S3Store } from '../dist/media/s3.js';
import { MediaService } from '../dist/media/media.js';

const command = process.argv[2];
if (!['check', 'status', 'move'].includes(command)) { console.error('usage: node scripts/media.mjs check|status|move'); process.exit(2); }
const problems = mediaProblems();
if (problems.length) { console.error(problems.map(p => `- ${p}`).join('\n')); process.exit(1); }

if (command === 'check') {
  if (mediaMode() !== 'r2') { console.error('MEDIA_STORAGE is not r2: nothing to check.'); process.exit(1); }
  const settings = r2Settings(), store = new S3Store(settings), key = `checks/${new Date().toISOString().slice(0, 10)}-${randomBytes(6).toString('hex')}.txt`, body = Buffer.from('tayarak media check\n');
  const step = async (name, run) => { try { const result = await run(); console.log(`ok   ${name}`); return result; } catch (error) { console.error(`FAIL ${name}: ${error.message}`); process.exitCode = 1; throw error; } };
  try {
    await step('put (the token can write to the bucket)', () => store.put(key, body, 'text/plain; charset=utf-8', 'no-store'));
    await step('head (the stored size matches)', async () => { const size = await store.head(key); if (size !== body.length) throw new Error(`size ${size}`); });
    // r2.dev refuses requests that look automated; a browser-like agent is enough for this one read.
    await step('public read (R2_PUBLIC_URL serves the object)', async () => { const r = await fetch(`${settings.publicUrl}/${key}`, { headers: { 'User-Agent': 'Mozilla/5.0 (tayarak media check)' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); if (Buffer.compare(Buffer.from(await r.arrayBuffer()), body)) throw new Error('different content'); });
  } catch { /* reported above; still delete */ } finally {
    await step('delete (nothing is left behind)', () => store.delete(key)).catch(() => undefined);
  }
  process.exit(process.exitCode ?? 0);
}

const db = new PrismaClient();
try {
  // Every table the media worker moves (`tables` in src/media/media.ts), one line each: a line left out would hide the
  // pictures that failed to move, or removed ones that are still public.
  const counts = async () => {
    for (const [name, rows] of [['ProductImage', db.productImage], ['ShopImage', db.shopImage], ['HomeBanner', db.homeBanner], ['ClinicImage', db.clinicImage]]) console.log(name.padEnd(12), JSON.stringify({
      onlyInDatabase: await rows.count({ where: { status: 'APPROVED', storedAt: null } }),
      withoutSmallCopy: await rows.count({ where: { status: 'APPROVED', storedAt: null, smallBytes: null } }),
      inBucket: await rows.count({ where: { status: 'APPROVED', storedAt: { not: null } } }),
      retiredStillInBucket: await rows.count({ where: { status: { in: ['REJECTED', 'REMOVED'] }, storedAt: { not: null } } }),
    }));
  };
  console.log(`mode ${mediaMode()}`); await counts();
  if (command === 'move') {
    const media = new MediaService(db);
    for (let round = 1; round <= 10_000; round++) {
      const result = await media.sweep();
      console.log(`round ${round}`, result);
      if (!result.thumbnails && !result.stored && !result.unstored) break;
    }
    console.log('after'); await counts();
  }
} finally { await db.$disconnect(); }
