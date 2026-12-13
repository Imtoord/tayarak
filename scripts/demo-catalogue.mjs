// Demo lab only: fills the owned synthetic lab with five Dairut merchants, their products and
// freely licensed photographs. Never run against the production seed or a real database.
// Photographs are fetched, resized and cached by scripts/demo-catalogue-photos.py, which records the
// Commons file page, licence and author for each one; this script only inserts what that produced.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');

const lab = JSON.parse(readFileSync('.local/owned-finance-lab.json', 'utf8'));
process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:5432/tayarak_dev?options=-csearch_path%3D${lab.schema}`;
const db = new PrismaClient();

// [name, pricePiasters, section, the search term for its photograph, or an exact photograph]
// An exact photograph is used where a search's first hit carried another maker's brand on the pack, which is
// not acceptable on a product card: { term, url, source, licence, author }.
const PHOTOS = {
  rice: { term: 'white rice bowl',
    url: 'https://upload.wikimedia.org/wikipedia/commons/6/6e/Uncooked_ST25_rice_on_bamboo_surface.jpg',
    source: 'https://commons.wikimedia.org/wiki/File:Uncooked_ST25_rice_on_bamboo_surface.jpg', licence: 'CC BY-SA 4.0', author: '' },
  sugar: { term: 'white sugar',
    url: 'https://upload.wikimedia.org/wikipedia/commons/6/65/Bowl_of_white_sugar_without_background.jpg',
    source: 'https://commons.wikimedia.org/wiki/File:Bowl_of_white_sugar_without_background.jpg', licence: 'CC BY 3.0', author: '' },
  oil: { term: 'sunflower oil bottle',
    url: 'https://upload.wikimedia.org/wikipedia/commons/6/60/Sunflower_oil.jpg',
    source: 'https://commons.wikimedia.org/wiki/File:Sunflower_oil.jpg', licence: 'CC BY-SA 4.0', author: 'Kulmalukko' },
  milk: { term: 'glass of milk',
    url: 'https://live.staticflickr.com/4541/38641303596_9938331f5d_b.jpg',
    source: 'https://www.flickr.com/photos/150669121@N05/38641303596', licence: 'CC BY 2.0', author: 'Push Doctor' },
};
const SHOPS = [
  { name: 'سوبر ماركت النور', category: 'GROCERY', products: [
    ['أرز مصري ١ كجم', 4200, 'أرز', PHOTOS.rice], ['سكر ١ كجم', 3800, 'بقالة', PHOTOS.sugar],
    ['زيت عباد الشمس ١ لتر', 9500, 'زيوت', PHOTOS.oil], ['شاي ١٠٠ فتلة', 6500, 'مشروبات', 'black tea bags'],
    ['لبن ١ لتر', 3400, 'ألبان', PHOTOS.milk], ['مكرونة إيتالية ٤٠٠ جم', 1800, 'بقالة', 'pasta spaghetti']] },
  { name: 'كشري التحرير', category: 'RESTAURANT', hours: [14 * 60, 23 * 60], products: [
    ['طبق كشري وسط', 4500, 'أطباق', 'koshary egyptian dish'], ['طبق كشري كبير', 6000, 'أطباق', 'koshari food plate'],
    ['فول مدمس', 2500, 'أطباق', 'ful medames'], ['طعمية ٤ حبات', 1500, 'مقبلات', 'falafel taameya'],
    ['مكرونة بالبشاميل', 5500, 'أطباق', 'macaroni bechamel'], ['عصير ليمون', 1200, 'مشروبات', 'lemon juice glass']] },
  { name: 'صيدلية الجامعة', category: 'PHARMACY', products: [
    ['باراسيتامول ٢٤ قرص', 4500, 'مسكنات', 'paracetamol tablets blister'], ['فيتامين سي ١٠٠٠ مجم', 8500, 'فيتامينات', 'vitamin c tablets'],
    ['محلول ملح ٥٠٠ مل', 2000, 'مستلزمات', 'saline solution bottle'], ['كمامات طبية ٥٠', 3500, 'مستلزمات', 'surgical mask'],
    ['مطهر جروح ١٠٠ مل', 3000, 'مستلزمات', 'antiseptic bottle'], ['شاش طبي معقم', 1500, 'مستلزمات', 'gauze bandage']] },
  { name: 'مخبز أبو خالد', category: 'BAKERY', products: [
    ['عيش بلدي ١٠ أرغفة', 1000, 'عيش', 'baladi bread egypt'], ['عيش فينو ٥ قطع', 1500, 'عيش', 'fino bread rolls'],
    ['كرواسون بالشوكولاتة', 1200, 'حلويات', 'chocolate croissant'], ['كيك إسفنجي', 4000, 'حلويات', 'sponge cake slice'],
    ['بيتزا صغيرة', 3500, 'معجنات', 'small pizza'], ['فطيرة جبنة', 2500, 'معجنات', 'cheese pastry']] },
  { name: 'خضار وفاكهة ديروط', category: 'OTHER', products: [
    ['طماطم ١ كجم', 1500, 'خضار', 'tomatoes basket'], ['بطاطس ١ كجم', 1200, 'خضار', 'potatoes'],
    ['بصل ١ كجم', 1000, 'خضار', 'onions'], ['برتقال ١ كجم', 1800, 'فاكهة', 'oranges'],
    ['مانجو ١ كجم', 4500, 'فاكهة', 'mango fruit'], ['موز ١ كجم', 2200, 'فاكهة', 'bananas']] },
];

const terms = {};
for (const shop of SHOPS) for (const [name, , , term] of shop.products) terms[`${shop.category}-${name.replace(/\s+/g, '-')}`] = term;
const manifest = JSON.parse(execFileSync('python3', ['scripts/demo-catalogue-photos.py', JSON.stringify(terms)], { encoding: 'utf8' }).trim().split('\n').pop());

// A branch is only listed while its region is active (apps/api/src/commerce/access.ts:38), and the app picks
// the region for the customer's basket itself, so take the region the caller measured and point the basket there.
const active = await db.region.findFirst({ where: { isActive: true }, select: { id: true, name: true } });
const regionId = process.env.REGION_ID || active?.id;
if (!regionId) throw new Error('no active region to seed into');
const customer = await db.user.findFirst({ where: { phone: lab.credentials.customer.phone }, select: { id: true } });
if (customer) {
  const existing = await db.cart.findFirst({ where: { customerId: customer.id }, select: { id: true } });
  if (existing) await db.cart.update({ where: { id: existing.id }, data: { regionId } });
  else await db.cart.create({ data: { customerId: customer.id, regionId } });
}
const merchant = await db.user.findFirstOrThrow({ where: { role: 'MERCHANT' }, select: { id: true } });
const sources = [];
let photos = 0, total = 0;
for (const shop of SHOPS) {
  const vendor = await db.vendor.create({ data: { name: shop.name, category: shop.category } });
  const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId, label: 'الفرع الرئيسي', addressText: 'شارع الجمهورية، ديروط', latitude: 27.5563, longitude: 30.8076, readyInSeconds: 900 } });
  // A shop with hours is the only way to see the closed line: this one opens at 14:00, so a morning capture
  // shows the header saying it is shut and when it opens.
  if (shop.hours) for (let weekday = 0; weekday < 7; weekday++) {
    await db.branchHours.create({ data: { branchId: branch.id, weekday, openMinute: shop.hours[0], closeMinute: shop.hours[1] } });
  }
  for (const [name, price, section] of shop.products) {
    total++;
    const product = await db.product.create({ data: { branchId: branch.id, name, pricePiasters: price, section, isApproved: true, isAvailable: true, stockQuantity: 25 } });
    const meta = manifest[`${shop.category}-${name.replace(/\s+/g, '-')}`];
    if (!meta) continue;
    const bytes = readFileSync(meta.file);
    await db.productImage.create({ data: { productId: product.id, status: 'APPROVED', bytes, smallBytes: bytes, width: meta.width, height: meta.height, sha256: createHash('sha256').update(bytes).digest('hex'), uploadedById: merchant.id, reviewedById: merchant.id, reviewedAt: new Date() } });
    photos++;
    sources.push({ product: name, shop: shop.name, source: meta.source, licence: meta.licence, author: meta.author });
  }
  console.log(shop.name, shop.products.length, 'products');
}
writeFileSync('.local/demo-catalogue-sources.json', JSON.stringify(sources, null, 1));
console.log('region', regionId, '| products', total, '| photographs', photos);
await db.$disconnect();
