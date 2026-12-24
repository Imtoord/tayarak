# Phase 2 — catalog, cart and master-order foundation

Catalog and cart APIs are authenticated and usable with approved inventory. **Live checkout remains unavailable**: no final delivery quote, routing, payment, dispatch or refund integration is implemented. Order creation is exercised only as a clearly marked sandbox operation in a dedicated test database. Production APIs cannot treat a missing quote as free delivery.

## Product management and catalog access

- `GET /api/catalog/branches?regionId=<id>&cursor=<last-id>`: CUSTOMER discovery of active branches/vendors/regions that contain approved, available stock. Pharmacy branches are excluded. Returns branch/vendor summaries, no staff grants or GPS coordinates. Up to 50 per page; pagination is not a cart/vendor limit.
- `GET /api/branches/:id/products?cursor=<last-id>`: CUSTOMER sees only approved, available, stocked items in active non-pharmacy branches. Staff retain branch/region scoping and can see management fields, including inventory/version/approval. RIDER, SUPPORT and FINANCE cannot manage catalogs.
- `POST /api/branches/:id/products`: MERCHANT for explicitly assigned branch, ADMIN in an assigned region, or SUPER_ADMIN. Body `{ name, pricePiasters, stockQuantity, reason, isAvailable?, isApproved? }`. A merchant cannot set `isApproved`; only region/global administrators approve. Product creation is unapproved by default.
- `PATCH /api/products/:id`: same scope; body `{ expectedVersion, reason, name?, pricePiasters?, stockQuantity?, isAvailable?, isApproved? }`. All numeric quantities/prices/versions are finite integers within PostgreSQL Int range. Stock/prices cannot be negative. Merchant content/name changes withdraw approval. Administrative approval does not enable pharmacy purchases in this phase.

Stock writes are absolute corrections with an expected version; checkout increments that same version when deducting stock. An editor with an old inventory version receives 409 instead of overwriting a concurrent deduction. Catalog management has audit reasons and transactional actor-scoped idempotency. No product-delete API is exposed; historical item snapshots are independent of current catalog names/prices.

## Order history and incoming order discovery

Both endpoints require authentication and accept only `limit`, `cursor` and `status` query parameters. `limit` defaults to 20 and must be an integer from 1 to 100. Unknown parameters, repeated/array values, invalid status enums or malformed cursors return 400. No caller-supplied customer/branch/region selector can widen authorization.

- `GET /api/orders`: each item also names what is in the order (`items`: the first three lines still in it with `name`, `options` and `qty`; `moreItems`: how many others) and `totalPiasters`, what the customer pays in all: the goods of the shops still in the order after their own discounts, plus the delivery. A cancelled order keeps what it was for. CUSTOMER sees only their own master orders across their history; ADMIN sees only parent orders in their currently granted regions. SUPER_ADMIN retains the explicit global role. MERCHANT, RIDER, SUPPORT and FINANCE receive 403.
- `GET /api/vendor-orders`: MERCHANT sees only suborders in currently assigned branches. ADMIN needs both the branch's region and the parent order's region in their current grants, so inconsistent legacy cross-region rows cannot leak parent state. SUPER_ADMIN sees all. CUSTOMER, RIDER, SUPPORT and FINANCE receive 403.

Results use `{ items, pageInfo: { limit, hasMore, nextCursor } }`. Follow `nextCursor` until it is null; an empty/final page has `hasMore: false`. There is no unscoped global total. `status` filters master `OrderStatus` on `/orders` and child `VendorOrderStatus` on `/vendor-orders`, before applying pagination.

Newest-first order is deterministic: master `createdAt DESC, id DESC`; vendor results use parent order `createdAt DESC` plus suborder `id DESC`, since the existing VendorOrder model has no separate creation timestamp. Its returned `createdAt` is that parent creation instant. Cursors encode the last timestamp/ID and bind to the endpoint/status filter; treat them as opaque bookmarks. Changing the status filter or endpoint requires starting without a cursor. Permissions are reapplied on every page, including after grant revocation. A cursor is never proof of access and does not require looking up an unscoped record. Newer insertions do not shift older pages; status changes between requests can still change membership, so refresh for current operational state.

Customer/admin history entries contain `id`, `regionId`, `status`, `version`, `isSandbox`, `createdAt`, `updatedAt`, `currency`, `productsTotalPiasters`, `goodsPiasters`, `paymentMethod`, `paymentVerification`, `chosenVehicleType`, `vendorOrderCount`, `shops` (each shop's `branchId`, `name`, `rating` and `billed`), `latestCancellation` (id/status/statusBefore/createdAt or null), `deliveryQuote: null` and `finalCheckoutAvailable: false`. `goodsPiasters` is what the goods come to without the shops that refused their part or took it back (their `billed` is false); every screen shows this amount. `productsTotalPiasters` is the stored total of all shop parts. A cancelled order, or one being cancelled, keeps all its shops in both. Use existing detail reads to inspect an individual order; they carry `goodsPiasters` and `vendorOrders[].billed` by the same rule. No customer identity/contact/destination, internal idempotency key, other vendor details or fake zero delivery price is returned.

Merchant/admin incoming entries contain `id`, `branchId`, `branchLabel`, child `status`/`version`, `itemTotalPiasters`, `createdAt`, `currency`, `isSandbox`, `masterStatus`, `cancellationRequested` and only that suborder's item snapshots (`id`, `productNameSnapshot`, `qty`, `unitPricePiasters`, `totalPiasters`). They never expand the master, sibling vendors/items, customer contact/destination, cancellation reasons/snapshots or whole-order merchandise/financial totals. `masterStatus` and the active-request boolean let merchants recognize a cancellation freeze even when delivered/disputed master history is preserved.

Examples: `GET /api/orders?limit=20&status=DELIVERED`; `GET /api/vendor-orders?limit=20&status=PENDING`. These are read-only discovery endpoints; they do not activate live checkout, change state or expose delivery quotes. No schema migration is needed.

## Private customer cart operations

- `POST /api/cart` body `{ regionId }`: create or reuse the authenticated customer's single cart. A populated cart cannot silently change regions; empty carts can switch active regions.
- `GET /api/cart`: reads only the current customer's cart. Contains version, item quantities, observed/current prices, price-change and availability flags, products subtotal in integer piasters, `deliveryQuote: null` and `finalCheckoutAvailable: false`.
- `PUT /api/cart/items/:productId` body `{ qty, expectedVersion }`: sets an absolute quantity; zero removes the line even if the product has become unavailable. Adding/updating a line validates its region, activity, approval and stock, and acknowledges its current server price. Each successful mutation increments the cart version. A stale version returns 409. One line per product and choice of sizes/add-ons (`optionIds`, F11.2c, see `production/VARIANTS.md`), no fixed vendor-count cap. Carts do not reserve stock.

All writes require `Idempotency-Key`, 8–128 letters/digits/underscore/hyphen. Idempotent retries return the original result, possibly an older cart version; clients can reload `GET /api/cart` for current state. A different request using the same actor/key returns 409. There is no API parameter selecting another customer's cart or granting a role.

## Sandbox-only order creation

`POST /api/orders` body:

```json
{
  "cartVersion": 3,
  "destinationText": "<customer destination>",
  "destinationLat": 30.0,
  "destinationLng": 31.0
}
```

Requires CUSTOMER, `Idempotency-Key`, **all** of `NODE_ENV=test`, `PHASE2_TEST_CHECKOUT=true`, and a configured `DATABASE_URL` whose database name ends in `_test`. The switch is intentionally absent from `.env.example` and normal startup. Test runners enable it only inside the Phase 2 test process. Outside that boundary the endpoint returns **503**, even if a client sends a fake quote, delivery amount or distance. Client monetary/identity/role fields are not accepted in test mode either. Existing local/production `.env` settings are not changed by tests.

The transaction rechecks current cart version, active region/vendor/branch, product approval/availability and stock, then requires current catalog prices to match the cart's acknowledged prices. Price changes return 409 and require cart refresh/acknowledgement. It atomically deducts stock using product versions, groups all lines by branch, creates one Order with N VendorOrders and item name/quantity/unit-price/total snapshots, records an audit event/receipt, and empties/increments the cart. It uses checked integer arithmetic and rejects overflowing EGP piaster totals. It never accepts a client price as authoritative.

The result is always `isSandbox: true`, `status: PENDING_CONFIRMATION`, `deliveryQuote: null`, `finalCheckoutAvailable: false`. It is **not a confirmed customer purchase**, a delivery-fee quote or a payment. There is no trusted delivery total until Phase 3. COD/PENDING verification defaults remain unchanged. Keys are scoped to the authenticated customer; simultaneous duplicate keys replay one result, and competing different keys cannot consume the same cart twice. Competing customers cannot consume the final stock item twice. Any failure rolls back stock, order rows, cart changes, receipts and audit together.

Tests use synthetic stock and remove their fixtures afterwards. There is no production stock reservation, reservation expiry or recovery job in Phase 2; do not enable real checkout by changing environment variables. Phase 3 must integrate an actual validated quote and review reservation expiry/stock lifecycle before live ordering.

## Server state transitions

`PATCH /api/vendor-orders/:id/status` body `{ status, expectedVersion, reason }`, with `Idempotency-Key`. MERCHANT is restricted to assigned branches; ADMIN needs region grants; SUPER_ADMIN is explicit. Customers and unrelated roles cannot change preparation states.

| From | Allowed next state |
|---|---|
| PENDING | ACCEPTED |
| ACCEPTED | PREPARING |
| PREPARING | READY |

Sandbox preparation starts in PENDING_CONFIRMATION/CONFIRMED. D3h additionally permits remaining unpicked branches to complete their existing preparation stages during PICKING_UP, preserving that parent phase and picked history; [current authority/binding/privacy and regression contract](PARTIAL_PICKUP_PREPARATION.md). Non-sandbox preparation remains503. There is no public master-status update, pickup, delivery, payment or refund transition. Master PENDING_CONFIRMATION becomes CONFIRMED only once every child is ACCEPTED/PREPARING/READY; pending/disputed/cancelled siblings cannot be silently dropped or counted as accepted. This sandbox preparation confirmation still does not create a live purchase or a quote.

Every child transition locks its parent before evaluating state, validates expected version, increments child/parent versions and records an audit event in the same serializable transaction. Cancellation uses the same parent lock. Every idempotent mutation also takes a transaction-scoped advisory lock derived from the actor/key before reading a receipt or executing business writes. This prevents simultaneous same-key work from repeatedly competing with its own successful request; hash collisions only serialize unrelated keys and do not merge their receipts. Serialization failures, including PostgreSQL 40001/40P01 from explicit locking queries, retry at most five times with bounded exponential backoff; exhaustion returns 409. Transactions have 5-second pool wait / 15-second execution limits. These are resource limits, not vendor-count restrictions.

## Whole-order cancellation requests

`POST /api/orders/:id/cancellation-requests` body `{ reason }`, with `Idempotency-Key`, is always available to the owning CUSTOMER, including for non-sandbox historical orders, partial pickups and delivery. No branch/suborder selector is accepted. It creates one active request with actor, original master status and all suborder states, and records an audit event. Replays/different keys while a request is active return that same request. Unrelated customers get 404; merchants cannot request cancellation on behalf of customers.

Pending/preparing orders move to CANCELLATION_REQUESTED and all later preparation actions are blocked. DELIVERED/CANCELLED/DISPUTED history is retained while recording the request; previously picked-up suborders remain picked up. No child is deleted, silently dropped, marked returned or refunded. No stock is automatically restored and no cancellation fee, return eligibility, transfer or refund is assumed. Physical/financial resolution, notifications and final closure remain Phase 5 work. Current order reads include cancellation-request summaries so a delivered order with a pending request is represented honestly.

## Additive migration and rollback

`20261121000100_catalog_master_orders` adds product inventory/version/approval, order/vendor versions and sandbox marker, private carts/items, and cancellation actor/snapshot/active-request fields. Existing products start unapproved with zero recorded stock rather than inventing inventory or compliance approval. Existing order rows remain non-sandbox. Legacy cancellation actor/snapshot fields are nullable; history is not fabricated.

Database checks enforce nonnegative inventory/prices/versions, positive cart/item quantities and correct item-total arithmetic. A PostgreSQL trigger rejects edits to saved order item names, quantities, unit prices, totals, parent assignment and non-null product reassignment. Setting the optional product reference to NULL on catalog deletion does not alter the historical snapshot. Test fixture deletion remains possible; there is no order-delete API.

The migration is atomic and adds tables/columns without dropping Phase 1 work. It deliberately fails on invalid existing product prices/item quantities or totals; inspect and resolve legacy discrepancies through reviewed corrections before deploying, rather than silently repairing commercial history. Apply with `corepack pnpm db:migrate` and `corepack pnpm db:migrate:test`, never `db push` or a reset of real data.

For rollback, disable the new API deployment and preserve its data; prefer a forward correction or restore a verified pre-migration backup into a separate database. Dropping Cart/CartItem, new inventory/cancellation fields or the snapshot trigger loses data/protection and is not an automatic safe down migration. Rolling back to Phase 1 code alone also loses cancellation freeze enforcement, so do not continue operations on Phase 2 orders with that older code.


D3i adds [owned synthetic independent Rider pickup storage](SANDBOX_PICKUP_ACK_STORAGE.md) with immutable v2 event and atomic vendor/master/remaining-route/Rider effects. All canonical funding, exact original independent actors/accepted assignment, current versions, complete shared cargo and cancellation/history gates remain. Forward32/33 are additive; no ACK HTTP command or ordinary/public pickup is enabled. Legacy v1 Rider readiness returns409 after final current scope if ACK history exists, instead of false no-custody flags. Scoped command/history/client integration is next; actual returns/refunds/delivery/settlements and launch review remain pending.
