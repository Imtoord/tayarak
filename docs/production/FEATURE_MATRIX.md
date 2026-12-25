# Feature matrix

This is the status of each feature the master directive names. It was checked against the code on `main` at 3b78306 (2026-12-06) and updated after PRs #122–#132 merged (1669bc2, 2026-12-07).

Status words follow the directive (§25). Never move a feature up a step without the evidence for that step.

| Word | Meaning |
|---|---|
| **Missing** | There is no code. |
| **Partial** | Some layers exist. The gaps are named. |
| **Branch** | Implemented on a feature branch that is not merged yet. |
| **Merged-L** | On `main` and verified locally (latest full run, 2026-12-07: API 764/764 + 8/8 + 19/19, portal 135/135, Flutter 157/61/16). **Not CI verified**: GitHub Actions has never run on these commits because of billing. |
| **Gated** | Built, but kept off until an owner decision (OWNER_DECISIONS.md). |

No feature is **Production ready** or **Deployed**.

Column legend: API = backend; DB = schema/migrations; Cust = customer app; Rider = Rider app; Merch = merchant portal; Admin = admin/finance/support portal.

## F3 — Real order lifecycle (cash on delivery)

| ID | Feature | API | DB | Cust | Rider | Merch | Admin | Status | Notes |
|---|---|---|---|---|---|---|---|---|---|
| F3.1 | Multi-vendor checkout, idempotent order, price/policy snapshots | ✓ | ✓ | ✓ | – | – | ✓ | Merged-L, Gated (D3, D4) | `LIVE_COD_REGIONS` empty means no real order. Promotion codes are part of checkout (F10.6); real orders refuse them until D12. |
| F3.2 | Merchant accept/refuse, preparation time, timeout | ✓ | ✓ | – | – | ✓ | ✓ | Merged-L | Missing items and substitutions exist (F10.9). |
| F3.3 | Dispatch: eligibility, capacity, cash exposure, offers, expiry, reassignment, manual dispatch with audit | ✓ | ✓ | – | ✓ | – | ✓ | Merged-L | |
| F3.4 | Pickup, merchant payment, per-shop custody | ✓ | ✓ | – | ✓ | ✓ | ✓ | Merged-L | |
| F3.5 | Delivery, cash collection, goods and fee kept apart, commission accrual | ✓ | ✓ | ✓ | ✓ | – | ✓ | Merged-L | |
| F3.6 | Cancellation, shop refusal, returns, restocking without duplicates | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Merged-L | |
| F3.7 | Append-only cash ledger, statements, commission payments, reversal with two-person approval | ✓ | ✓ | – | ✓ | ✓ | ✓ | Merged-L, Gated (D4) | LEDGER.md |
| F3.7b | Commission page («العمولة»): percentage per vehicle for deliveries and rides and per shop for goods, shop accounts, payments and waivers with two people | ✓ | ✓ | – | ✓ | – | ✓ | Merged-L | SHOP_COMMISSION.md. No real shop has paid through it. |
| F3.8 | "Order anything" (اطلب أي حاجة): free-text request, fixed fee, spending limit, Rider buys with own cash, receipt photo, delivery and cash collection, cancel and dispute | ✓ | ✓ | ✓ | ✓ | – | ✓ | Merged-L, Gated (D3, D4, D19) | ANYTHING_ORDERS.md. `ANYTHING_ORDERS_REGIONS` empty means closed; the home tile then offers the shop list. No real phone camera tried. |

## F4 — Maps, routing, GPS

| ID | Feature | Status | Notes |
|---|---|---|---|
| F4.1 | Self-hosted OSRM adapter (per-vehicle servers, blocked matrix, no car fallback) | Merged-L, Gated (D2) | ROUTING.md. The stand-in server is tested. A real OSRM build has not been run (needs Docker). |
| F4.2 | Regions | Merged-L (#129), Gated (D3) | Regions, their scoping and polygon boundaries exist; an address outside the boundary is refused. Boundaries are drawn by staff; the launch area is D3. |
| F4.3 | Customer address: GPS fix or map pin, saved addresses | Merged-L | Landmarks are a free-text field. |
| F4.4 | Rider GPS only while online, foreground notification, consent | Merged-L | Not verified on a device. |
| F4.5 | Map tiles (self-hosted Planetiler + TileServer GL) | Merged-L | MAPS.md. Not built (needs Docker). Kept as the fallback to Protomaps. |
| F4.5a | Protomaps basemap through the API (MAP-01): key on the server, vector tiles in portal (MapLibre) and both apps (vector_map_tiles), Arabic and English labels | PR #135 (`claude/v4-maps`) | Real tiles drawn from the real key on the development PC (headless Edge: portal style and Flutter web, synthetic points). Not on a phone. Commercial use of the hosted API is an owner decision (MAPS.md). |
| F4.5b | Customer follows the Rider carrying their order (TRACK-01): `GET /api/orders/:id/tracking`, polled every 15 s; position only while fresh and only to the order's customer; own stops only; planned arrival labelled an estimate | Branch (`claude/v4-tracking`, stacked on #135) | Locally verified with synthetic positions: API 5 tests, Flutter 8 tests. No route line for the customer and no live ETA recalculation (ETA-01). TRACKING.md. |
| F4.6 | Open-in-maps navigation | Merged-L | |
| F4.7 | Live customer tracking on a map | Partial | There is a status timeline. A live Rider position for the customer is missing. |

## F5 — Identity

| ID | Feature | Status | Notes |
|---|---|---|---|
| F5.1 | Sign-up with a code, recovery, scrypt hashing | Merged-L | Codes go by email (owner, 18 Dec 2026); SMS removed (D5). |
| F5.2 | Shared Postgres rate limits | Merged-L | |
| F5.3 | Access and refresh tokens, rotation, reuse detection, Keystore storage, session limits | Merged-L | |
| F5.4 | Staff MFA (and optional shop MFA) | Merged-L | |
| F5.5 | Staff-made customer accounts | Merged-L, Gated (D5) | |
| F5.6 | Account deletion and pseudonymisation | Merged-L | |

## F6 — Flutter engineering and Android

| ID | Feature | Status | Notes |
|---|---|---|---|
| F6.1 | Release config: R8, no backup, signing from key.properties, unsigned AAB CI job | Merged-L | Not built locally: there is no Android SDK, and accepting its licenses is the owner's decision. |
| F6.2 | Crash reports with redaction (self-hosted, off by default) | Merged-L | |
| F6.3 | Adaptive icons and splash | Locally verified (emulator) | Working mark from the portal's icon (owner request, 10 Dec 2026); animated splash with reduced-motion fallback; widget tests. The approved logo replaces the mark (BRAND.md). |
| F6.4 | Push notifications (FCM) | Built, Android; off until the build has the Firebase flags and the server has `PUSH_PROVIDER=fcm` (PUSH.md) | Real-order notices only. Not yet tried against Google. |
| F6.5 | English LTR localization | Merged (#134) | Customer and Rider apps, with a language switch. Flutter and repo checks passed locally on the branch. The portal is Arabic only. Not checked on a device. |

## F10 — Customer features

| ID | Feature | Status | Branch | Notes |
|---|---|---|---|---|
| F10.1 | Home: region discovery, categories, shops | Merged-L, Gated (D12 for offers) | `claude/p3home` | Shop categories (VendorCategory); product categories curated by region staff from shop sections; featured shops with order and end date (portal «صفوف الرئيسية», audited); offers row hidden until D12; recently viewed on the phone only (DISCOVERY_AND_ADDRESSES.md). |
| F10.2 | Search with Arabic normalization | Merged-L | | `tayarak_search_form`. Price, rating and delivery-time filters and suggestions are missing. |
| F10.3 | Favorites | Merged-L (#123) | `claude/f10-favorites-reorder` | Opening a favorite: branch `claude/v4-customer`. Each favorite carries its `shop` (none once hidden or switched off); a tap opens the shop, and a saved product opens on its own sheet. |
| F10.4 | Reorder with revalidation | Merged-L (#123) | `claude/f10-favorites-reorder` | There are no approved-alternative data, so no alternatives are offered. |
| F10.5 | Ratings and reviews with moderation | Merged-L (#124), Gated (D11) | `claude/f10-reviews` | Order-anything requests: the customer rates the Rider (`claude/p2track`, ANYTHING_ORDERS.md). |
| F10.6 | Coupons and promotions | Merged-L (#127), Gated (D12) | `claude/f10-promotions` | Real orders refuse codes until D12. |
| F10.7 | Scheduled orders | Merged-L (#131), Gated (D15) | `claude/f10-scheduled-orders` | |
| F10.8 | Referrals and loyalty | Merged-L (#132), Gated (D13) | `claude/f10-referrals` | |
| F10.9 | Product substitutions | Merged-L (#128) | `claude/f10-substitutions` | Any increase needs the customer; D14 would pre-approve small ones. |
| F10.10 | Live tracking | Partial | | See F4.7. |
| F10.11 | Order chat (customer ↔ Rider, customer ↔ shop, Rider ↔ shop), my chats, read receipts, staff inbox, support, report and block | Merged-L | Real orders and the staff inbox need `LIVE_CHAT_ENABLED` and `CHAT_STAFF_INBOX_ENABLED` (D7, D8); pictures and voice on hold | CHAT.md |
| F10.12 | Arabic and English | Merged-L | `claude/p3portal` | Apps: both (#134). Portal: both, chosen in the header and kept in a cookie; Arabic is the default (`apps/admin/src/l10n`). A few dates the API sends only as Arabic text stay Arabic. |

## F11 — Merchant portal

| ID | Feature | Status | Notes |
|---|---|---|---|
| F11.1 | Orders: accept, refuse, prepare, ready, returns, live cash | Merged-L | |
| F11.2 | Catalog: products, pictures with moderation, stock | Merged-L | Sections, descriptions and CSV are F11.2a/b; sizes and add-ons are F11.2c. |
| F11.3 | Branch open/close toggle and preparation time | Merged-L | |
| F11.4 | Weekly hours, holidays, temporary closures | Merged-L (#125) | `claude/f11-branch-hours` |
| F11.5 | Merchant promotions | Merged-L (#127), Gated (D12) | The merchant accepts merchant-funded promotions. |
| F11.6 | Statements and reports | Branch (claude/p3reports) | Sales by category (menu section), product, branch and day for a shop (`/merchant/sales`) and for region staff (`/finance/sales`, with delivery fees and commission as separate totals); returns and refunds listed apart; CSV download. The Rider statement summary (trips, cash, commission) on the Rider app (copy as CSV or text) and in the portal (CSV and a printable page). MERCHANT_REPORTS.md. |

## F12 — Rider app

| ID | Feature | Status | Notes |
|---|---|---|---|
| F12.1 | Online/offline, offers, active orders, pickup/delivery steps, failure reporting | Merged-L | |
| F12.2 | Earnings, commission owed, statement, payment acknowledgements | Merged-L | |
| F12.3 | Performance indicators (acceptance, on-time, ratings) | Merged-L (#130) | Informational only. |

## F13 — Admin dashboard

| ID | Feature | Status | Notes |
|---|---|---|---|
| F13.1 | Global layout: role-aware navigation, region selector | Partial | Language (العربية/English) and theme (device/light/dark) selectors are in the header (`claude/p3portal`). Breadcrumbs and global search are missing. |
| F13.2 | Overview metrics | Merged-L (#126) | `/overview` exists, with real data. Charts, period comparison and the metric-definition catalogue are missing. |
| F13.3 | Live operations: dispatch desk, overdue orders, manual assignment | Merged-L | |
| F13.4 | Order management with timeline and audit | Merged-L | |
| F13.5–7 | Merchant, Rider, customer management | Partial | Approval and suspension exist. Document verification and complaint views are missing. |
| F13.8 | Region management | Branch | Polygons exist (#129). Per-region rollout on `/rollout` (REGION_ROLLOUT.md): a super admin switches shop orders, order anything, parcels, rides or chat off and on per region, with version, reason and audit, inside the server settings, which stay the outer gate. |
| F13.9 | Versioned pricing and commission center | Partial | Versions exist. Simulation, approval workflow and change previews are missing. |
| F13.10 | Finance dashboard | Merged-L | Accountant export is missing. |
| F13.11 | Support desk | Merged-L | SLA tracking is missing. |
| F13.12 | Marketing and growth | Missing | Depends on D12 and D13. |
| F13.13 | Analytics | Partial (#126) | Period metrics with definitions (METRICS.md). Order funnel on `/overview` (Branch): shop viewed → added to cart → checkout → placed → delivered, as daily customer counts with conversions; the app reports the first three without storing who (PRIVACY.md). Cohort retention beyond "returning customers" is missing. |
| F13.14 | Security admin: sessions, MFA, audit log | Branch (claude/p3reports) | The audit log explorer (#126), service health (`/health`) and backup status (`/backups`: last backups, failures, off-site copy, restore drills, from `"BackupRun"` that the backup service inserts with an INSERT-only login). runbooks/restore.md. |

## F7, F8 — Infrastructure and privacy

| ID | Feature | Status | Notes |
|---|---|---|---|
| F7 | Non-root images, compose, Caddy, backups, restore drill, scanning, leader lock | Merged-L | Images and compose have never been built here (needs Docker). There is no server yet (D1). |
| F8 | Retention purge, deletion, privacy and terms pages, data inventory | Merged-L, Gated (D7, D8) | PRIVACY.md |
| CI | Local CI scripts | Merged-L (#122) | `claude/stage-a-local-ci`. LOCAL_CI_GUIDE.md |

## Catalog (Phase 3, 2026-12-09)

| ID | Feature | Status | Notes |
|---|---|---|---|
| F11.2a | Product sections and descriptions | Branch (`claude/p3-catalog`) | Shop's own sections ("مشروبات"), shown grouped to customers; descriptions on the product sheet; reviewed like the name. |
| F11.2b | CSV import with row-by-row preview, export, bulk price and stock update | Branch (`claude/p3-catalog`) | At most 500 rows and 1 MB (these two routes only; every other JSON body stays at 100 KB); only a clean preview applies, in one transaction; duplicates by name refused, each refused row with its reason in Arabic; price and stock changes keep the approval. |
| F11.2c | Variants, sizes and add-ons | Branch (`claude/p3variants`) | Owner decision 12 Dec 2026. One required size group (its price replaces the product price) and add-on groups with min/max, each option priced and switchable per shop; server prices every line; one cart line per choice; immutable `optionsSnapshot` on the order line; a substitution clears options; options are not in the CSV. See [VARIANTS.md](VARIANTS.md). |

## Personal ride (مشوار شخصي, 2026-12-11)

| ID | Feature | Status | Notes |
|---|---|---|---|
| R1 | Ride tariff per region and vehicle, fare quote on real roads | Merged-L, Gated (D18) | API, DB, Admin. Closed while `LIVE_RIDE_REGIONS` is empty. PERSONAL_RIDE.md |
| R2 | Ride request, search for the nearest free Rider, start code, cash fare and commission in the ledger, cancellations, staff actions | Merged-L, Gated (D18) | API, DB. Own dispatch; the shop dispatch is unchanged. Rides are kept out of shop-order lists, counts, metrics and referrals. |
| R3 | Customer screens: where to, fare, follow the ride, my rides | Merged-L, Gated (D18) | Cust. The home tile is always there and says that rides do not work in the area until the region is open. |
| R4 | Rider screens: ride offers, the four steps, my rides | Merged-L, Gated (D18) | Rider |
| R5 | Portal: rides list, history, hand-made offer, cancel, ride tariff with examples | Merged-L, Gated (D18) | Admin, Support (read) |

Not verified: any device run with real GPS, a real road provider answering a ride quote, push for ride notices through Google. Licensing, insurance, vehicles that may carry a passenger, fare numbers and any cancellation or waiting fee are owner and counsel decisions (D18).

