// Demo lab only: fills the owned synthetic lab with five Dairut merchants, their products and
// freely licensed photographs. Never run against the production seed or a real database.
// Photographs come from Wikimedia Commons through its API; the file page is recorded per product
// in .local/demo-catalogue-sources.json so the licence and the author can be traced.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');

const lab = JSON.parse(readFileSync('.local/owned-finance-lab.json', 'utf8'));
process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:5432/tayarak_dev?options=-csearch_path%3D${lab.schema}`;
const db = new PrismaClient();

const SHOPS = [
  { name: 'سوبر ماركت النور', category: 'GROCERY', photo: 'supermarket aisle egypt', products: [
    ['أرز مصري ١ كجم', 4200, 'أرز'], ['سكر ١ كجم', 3800, 'بقالة'], ['زيت عافية ١ لتر', 9500, 'زيوت'],
    ['شاي العروسة ١٠٠ فتلة', 6500, 'مشروبات'], ['لبن جهينة ١ لتر', 3400, 'ألبان'], ['مكرونة إيتالية ٤٠٠ جم', 1800, 'بقالة']] },
  { name: 'كشري التحرير', category: 'RESTAURANT', photo: 'koshary egyptian food', products: [
    ['طبق كشري وسط', 4500, 'أطباق'], ['طبق كشري كبير', 6000, 'أطباق'], ['فول مدمس', 2500, 'أطباق'],
    ['طعمية ٤ حبات', 1500, 'مقبلات'], ['مكرونة بالبشاميل', 5500, 'أطباق'], ['عصير ليمون', 1200, 'مشروبات']] },
  { name: 'صيدلية الجامعة', category: 'PHARMACY', photo: 'pharmacy shelves medicine', products: [
    ['بنادول إكسترا ٢٤ قرص', 4500, 'مسكنات'], ['فيتامين سي ١٠٠٠ مجم', 8500, 'فيتامينات'],
    ['محلول ملح ٥٠٠ مل', 2000, 'مستلزمات'], ['كمامات طبية ٥٠', 3500, 'مستلزمات'],
    ['مطهر جروح ١٠٠ مل', 3000, 'مستلزمات'], ['شاش طبي معقم', 1500, 'مستلزمات']] },
  { name: 'مخبز أبو خالد', category: 'BAKERY', photo: 'baladi bread bakery egypt', products: [
    ['عيش بلدي ١٠ أرغفة', 1000, 'عيش'], ['عيش فينو ٥ قطع', 1500, 'عيش'],
    ['كرواسون بالشوكولاتة', 1200, 'حلويات'], ['كيك إسفنجي', 4000, 'حلويات'],
    ['بيتزا صغيرة', 3500, 'معجنات'], ['فطيرة جبنة', 2500, 'معجنات']] },
  { name: 'خضار وفاكهة ديروط', category: 'OTHER', photo: 'vegetables market tomatoes', products: [
    ['طماطم ١ كجم', 1500, 'خضار'], ['بطاطس ١ كجم', 1200, 'خضار'], ['بصل ١ كجم', 1000, 'خضار'],
    ['برتقال ١ كجم', 1800, 'فاكهة'], ['مانجو ١ كجم', 4500, 'فاكهة'], ['موز ١ كجم', 2200, 'فاكهة']] },
];

const commons = async (term) => {
  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search'
    + `&gsrsearch=${encodeURIComponent(term + ' filetype:bitmap')}&gsrlimit=1&gsrnamespace=6`
    + '&prop=imageinfo&iiprop=url|extmetadata|size&iiurlwidth=400';
  const json = await (await fetch(url, { headers: { 'User-Agent': 'Tayarak demo seed (local lab)' } })).json();
  const page = Object.values(json?.query?.pages ?? {})[0];
  const info = page?.imageinfo?.[0];
  if (!info?.thumburl) return null;
  const bytes = Buffer.from(await (await fetch(info.thumburl, { headers: { 'User-Agent': 'Tayarak demo seed (local lab)' } })).arrayBuffer());
  const meta = info.extmetadata ?? {};
  // The database refuses a picture over 400 KB or one outside 200-1600 px, so keep to its limits.
  if (bytes.length < 100 || bytes.length > 400000) return null;
  return {
    bytes,
    width: info.thumbwidth ?? info.width,
    height: info.thumbheight ?? info.height,
    source: info.descriptionurl ?? info.url,
    licence: (meta.LicenseShortName?.value ?? 'unknown').replace(/<[^>]+>/g, ''),
    author: (meta.Artist?.value ?? '').replace(/<[^>]+>/g, '').slice(0, 80),
  };
};

// The region the demo customer's own basket is in, so these shops appear in the app they open.
// The region the app itself shows the demo customer: the lab names it "مختبر مالي مصطنع".
const cart = await db.cart.findFirst({ where: { customer: { phone: lab.credentials.customer.phone } }, select: { regionId: true } });
const labShop = await db.vendorBranch.findFirst({ where: { vendor: { name: 'محل مصطنع 1' } }, select: { regionId: true } });
// A branch is only listed while its region is active (apps/api/src/commerce/access.ts:38), so seed into an
// active one and move the demo customer's basket there, otherwise the shops exist and nobody can see them.
const active = await db.region.findFirst({ where: { isActive: true }, select: { id: true, name: true } });
const regionId = process.env.REGION_ID || active?.id || labShop?.regionId || cart?.regionId || (await db.vendorBranch.findFirstOrThrow({ select: { regionId: true } })).regionId;
const customer = await db.user.findFirst({ where: { phone: lab.credentials.customer.phone }, select: { id: true } });
if (customer) {
  const existingCart = await db.cart.findFirst({ where: { customerId: customer.id }, select: { id: true } });
  if (existingCart) await db.cart.update({ where: { id: existingCart.id }, data: { regionId } });
  else await db.cart.create({ data: { customerId: customer.id, regionId } });
}
console.log('region', regionId, active?.name ?? '(given)');
const merchant = await db.user.findFirstOrThrow({ where: { role: 'MERCHANT' }, select: { id: true } });
const sources = [];
for (const shop of SHOPS) {
  try {
  const vendor = await db.vendor.create({ data: { name: shop.name, category: shop.category } });
  const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId, label: 'الفرع الرئيسي', addressText: 'شارع الجمهورية، ديروط', latitude: 27.5563, longitude: 30.8076, readyInSeconds: 900 } });
  for (const [name, price, section] of shop.products) {
    const product = await db.product.create({ data: { branchId: branch.id, name, pricePiasters: price, section, isApproved: true, isAvailable: true, stockQuantity: 25 } });
    let photo = null;
    try { photo = await commons(shop.photo); } catch { photo = null; }
    if (photo) {
      await db.productImage.create({ data: { productId: product.id, status: 'APPROVED', bytes: photo.bytes, smallBytes: photo.bytes, width: photo.width, height: photo.height, sha256: createHash('sha256').update(photo.bytes).digest('hex'), uploadedById: merchant.id, reviewedById: merchant.id, reviewedAt: new Date() } });
      sources.push({ product: name, source: photo.source, licence: photo.licence, author: photo.author });
    }
  }
  console.log(shop.name, shop.products.length, 'products');
  } catch (e) { console.log('SKIP', shop.name, String(e.message).split('\n').filter(Boolean).slice(-1)[0].slice(0, 160)); }
}
writeFileSync('.local/demo-catalogue-sources.json', JSON.stringify(sources, null, 1));
console.log('photographs', sources.length, 'of', SHOPS.reduce((n, s) => n + s.products.length, 0));
await db.$disconnect();
