# Product pictures

Code: `apps/api/src/commerce/images.ts` and `jpeg.ts`, portal `product-picture.tsx` and `/catalog`. Migration: `20261203003000_product_images`. Tests: `apps/api/test/product-images.test.mjs`, `apps/admin/test/picture.test.mjs`.

## Flow

1. A shop chooses any photo. The browser turns it upright, shrinks it to 1200 pixels at most, and saves it as a JPEG.
2. The service rebuilds the file from only the parts that draw the picture. Location, phone model, embedded previews, comments and hidden data after the end are dropped. Other formats, broken files, sides outside 200–1600 pixels and files over 400,000 bytes are refused.
3. A shop's picture shows to customers at once and replaces the one before it (owner, 1 January 2027), like one sent by an administrator. Staff can remove any picture afterwards.
4. Only a pharmacy's picture waits for review, and customers keep the previous one meanwhile. `/catalog` → «محتاج مراجعة» lists those, and every product that is hidden from customers. A refusal needs a reason, and the shop sees it.

## API

| Route | Who | Result |
|---|---|---|
| `POST /api/products/:id/image`, body `image/jpeg`, `Idempotency-Key` | shop of that branch, region administrator | 201 with `status` |
| `DELETE /api/products/:id/image` `{ reason }` | same | removes the shown and the waiting picture |
| `POST /api/product-images/:id/review` `{ approve, reason }` | region administrator | 409 if it no longer waits |
| `GET /api/product-images/:id/preview` | same as upload | any picture in use, `no-store` |
| `GET /api/product-images/:id` | public | only an approved picture of an approved product, cached for one hour |
| `GET /api/admin/regions/:id/products-to-review?after=` | region administrator | products or pictures that wait |

Product lists and the cart carry `imageId` (or null).

## Storage

Pictures are stored in PostgreSQL. A normal backup contains them, and the offline demo needs no file service. A refused, replaced or removed picture loses its content but keeps its record, size, hash and reviewer. At 100–300 KB each, 10,000 products need 1–3 GB. Before a region grows past that, move the content to private object storage; only `images.ts` reads it.

## Not included

- Automatic detection of unsuitable pictures. A person reviews each one.
- Several pictures per product, shop logos, and prescription uploads. Prescriptions stay blocked for legal review.
- The four pictures in `apps/api/scripts/demo-pictures/` are original drawings for the demo, not third-party art.

The migration only adds one table. Older code ignores it.
