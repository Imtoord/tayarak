# Search and saved addresses

Code: `apps/api/src/commerce/addresses.ts`, `apps/customer/lib/customer_search.dart`, `customer_addresses.dart`, `packages/tayarak_api/lib/discovery.dart`. Migration: `20261203005000_customer_addresses`. Tests: `apps/api/test/discovery.test.mjs`, `apps/customer/test/discovery_test.dart`.

## Search

`GET /api/catalog/search?regionId&q` returns up to 20 shops and 40 products of one region. It shows only what a customer could order: approved, available, in stock, from an active shop, and never from a pharmacy. A shop that is shut now is marked, not hidden.

Two optional filters: `openNow=true` keeps only shops open now, and `sort=price` puts the lowest price first. The filters and the order apply **before** the limits of 20 and 40, so cheaper products of shut shops never push out an open shop. The price that is compared is the lowest one a customer can pay (the cheapest size, for a product sold by size). Each product carries the same fields as on its shop's page.

The database function `tayarak_search_form` gives both sides of the comparison the same form, so «قهوه» finds «قهوة» and «اصليه» finds «أصلية». Names that start with the typed words come first, then the lower price. Wildcards are treated as normal letters.

There is no text index. The search reads the products of one region only. Measure again before a region passes about 50,000 products; a trigram index is the next step.

## Addresses

| Route | Result |
|---|---|
| `GET /api/customer/addresses` | own addresses, last used first, at most 10 |
| `POST`, `PATCH /:id` | label, details and a point. `PATCH` needs `expectedVersion` |
| `POST /:id/used` | puts it first next time |
| `DELETE /:id` | removes it, and leaves no copy in the stored answers of earlier requests |

- Only the customer reads their list. No staff route shows it.
- An order keeps its own copy of the address text, so editing or removing an address never changes an order. The Rider sees that text after accepting.
- The customer chooses the point: a pin on the map, or one GPS fix when they ask for it ([production/MAPS.md](production/MAPS.md)). Only the demo offers two made-up points; elsewhere nothing is saved without a chosen one.
- If saved addresses cannot be read, checkout still works with the demo points.

## Home rows

Code: `apps/api/src/commerce/home.ts`, `apps/customer/lib/home_discovery.dart`, `packages/tayarak_api/lib/recently_viewed.dart`, portal `apps/admin/src/app/home-rows/`. Migration: `20261212700000_home_discovery`. Tests: `apps/api/test/home-discovery.test.mjs`, `apps/customer/test/home_discovery_test.dart`, `apps/admin/test/home-rows.test.mjs`. Routes: [API_CONTRACT.md](API_CONTRACT.md#customer-home-rows-roadmap-f101).

Under the banners the signed-in customer sees, for the region of their cart, only rows that have something in them:

| Row | Where it comes from |
|---|---|
| «محلات تانية» (More shops) | `ShopKind`: the shop types the staff added; see [SHOP_KINDS.md](production/SHOP_KINDS.md) |
| «تسوّق حسب القسم» (Shop by category) | `ProductCategory`: a name in Arabic and English that region staff give to a list of shop sections (the free-text `Product.section`). A product belongs to a category when `tayarak_search_form(trim(section))` is one of the category's sections, so «مشروبات» and «مشروبـات» meet. A category with nothing orderable now is not sent. A tap lists the category across the region's shops (at most 60, open shops first, then the lowest price a customer can pay), each product with the same fields as on its shop's page; «+» adds to the same cart, a tap opens the product sheet on its shop's page. |
| «مميز» (Featured) | `FeaturedShop`: a shop, an order and an optional end, set by region staff in the portal page «صفوف الرئيسية». Only an active, non-pharmacy shop of the region can be featured; it is shown only while it has something to order and its end has not passed. At most 12; featuring an ended shop again takes the ended row down first. |
| «عروض» (Offers) | Active, started, not used-up, non-personal promotion codes of the region. **Hidden while `PROMOTIONS_ACCOUNTING_APPROVED` is not `true`** (owner decision D12, [PROMOTIONS.md](production/PROMOTIONS.md)): the service then answers `enabled: false` with no items, and the app shows no row. Nothing is invented: each card is a real code that the cart checks again. Every active code of the region would be shown; a "public" flag per promotion is not built. |
| «شفتها قريب» (Recently viewed) | The last 10 products whose sheet the customer opened, newest first. Kept **on the phone only** (Android Keystore-backed storage, memory elsewhere); no request is made for it. Stored with the account id: cleared on sign-out, and a list of another account is dropped when read. The price is not kept, so a stale price is never shown; a tap opens the shop's current page on that product if it is still sold. |

Staff changes take an `Idempotency-Key`, write an `AuditLog` row and are only ever taken down (with who, when and why), never deleted. Pharmacy products and shops never appear in any row.
