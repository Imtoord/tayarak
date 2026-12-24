# Testing matrix

Which test covers which requirement, by role. API tests run against a real local PostgreSQL (`apps/api/test`, each in its own schema); portal tests are `node:test` on the logic modules (`apps/admin/test`); Flutter tests are widget and unit tests (`packages/tayarak_api/test`, `apps/customer/test`, `apps/rider/test`). "Device" and "browser end to end" are listed where they are **not** covered.

| Requirement | API | Portal | Flutter | Not covered |
|---|---|---|---|---|
| Order anything: quote, confirm, Rider race, spending-limit raise, receipt photo, purchase and delivery rows, cancel rules, forbidden goods, database rules | `anything-orders` | `anything` | `anything_test` (customer and Rider), tour at text size 2 | Real phone camera, real shop, real roads |
| Multi-shop cart, quote, real COD order (1, 4, 30 shops) | `phase3`, `funded-checkout`, `live-cod`, `quality` | `management` (fees for 1/4/30) | `customer_checkout_test` | Real OSRM roads |
| Shop accept, prepare, refuse, substitutions | `phase2`, `substitutions`, `cross-feature` | `substitutions` | `substitutions_test` | |
| Dispatch, offers, manual assignment, overdue commission block | `phase3`, `live-cod`, `live-returns` | | `resilience_test` (Rider) | Real GPS |
| Pickup payment, handover, delivery, cash ledger | `live-cod`, `cash-ledger`, `db-integrity` | `live-ledger` | `delivery_screen_test` | Physical handover |
| Cancellation at every stage (FIN-01) | `live-cod`, `recovery` | `recovery` | `recovery_flows_test` | |
| Returns after delivery, partial, restock once | `live-returns`, `recovery` | `live-returns` | `live_return_test` | |
| Statements weekly/monthly, shop statement, finance report, accountant export | `live-cod`, `live-returns`, `settlements` | `live-ledger`, `settlements` | `live_statement_test` | Accountant review |
| Notices, chat, push | `live-cod`, `chat`, `push` | | `notifications_test`, `chat_test` | Real FCM delivery |
| Tracking and ETA | `order-tracking`, `order-isolation` | | `tracking_test` | Device GPS |
| Catalog, pictures, sections, CSV import/export, low stock | `product-images`, `catalog-import`, `sales-report` | `catalog-csv`, `picture` | `product_sections_test` | |
| Search, filters, suggestions | `discovery` | | `discovery_test` | |
| Favorites, reorder, reviews, promotions, referrals, scheduling | `favorites-reorder`, `reviews`, `promotions`, `referrals`, `scheduled-orders` | `reviews`, `promotions`, `referrals`, `scheduled` | `favorites_test`, `reviews_test`, `slot_picker_test` | |
| Accounts, OTP, MFA, refresh tokens, deletion, sessions, passwords | `accounts`, `attempt-limits` | `accounts`, `web-session` | `accounts_test`, `session_test` | Real SMS |
| Roles and grants, sandbox isolation, audit origin | `db-roles`, `audit-origin`, `order-isolation`, `config` | | | |
| Support desk, SLA, join requests, admin search, health, tariff preview, region pause | `support`, `join-requests`, `global-search`, `service-health`, `tariff-preview`, `live-cod` | `support` | | |
| Arabic/English, contrast, layout | | | `l10n_test`, `tour_test` (26 screens) | TalkBack on a phone |
| Portal pages | page checks in `scripts/capture-portal.mjs`; browser journeys in `apps/admin/e2e` (`corepack pnpm e2e`, [PORTAL_E2E.md](PORTAL_E2E.md)) with axe WCAG A/AA checks | | | Keyboard order, screen reader, e2e not yet in CI |
| Infrastructure | `scripts/local-ci.test.mjs`, repo checks | | | Docker images, compose, restore drill (no Docker here) |

| Who may call each registered route, and staff routes closed to customers, Riders and shops | `route-guards` | | | |
| A lost answer, then the same request again: order, offer, payment, ride step | `live-cod`, `dispatch-retry`, `money-gaps` | `money-gaps`, `recovery` | `one_screen_cart_test`, `resilience_test`, `rider_ride_test` | A real weak network |
| A cash row reversed by two people and recorded again | `money-gaps` | `money-gaps` | | |
| Backup that lost its place in the database log | `scripts/backup.test.mjs` (stand-ins for the PostgreSQL programs) | | | A real PostgreSQL server |

The 350 cases of the full test, each with its test, are in [TEST_CASES.md](TEST_CASES.md). The results of the last full run are in [FULL_TEST_2026-12-23.md](FULL_TEST_2026-12-23.md); older counts are in [LOCAL_CI_REPORT.md](LOCAL_CI_REPORT.md).
