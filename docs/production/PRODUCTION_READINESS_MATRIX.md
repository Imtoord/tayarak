# Production readiness matrix

Phase F0, 5 December 2026, `main` at `1f5e1be`. This matrix is about readiness for **production** (real users, real cash on delivery, Android). It is different from [PRELAUNCH_ACCEPTANCE.md](../PRELAUNCH_ACCEPTANCE.md), which tracks features in the synthetic demo. A feature can be "مكتمل" in the demo and still be **Not ready** here.

## Status key

| Status | Meaning |
|---|---|
| **Ready** | Works without sandbox flags, tested, and nothing material is missing for a pilot |
| **Partial** | Production code exists, but a listed gap must be closed |
| **Sandbox only** | Works only with `NODE_ENV=test`, a `_test` database and sandbox flags |
| **Missing** | Not built |
| **Owner** | Waiting for an owner or counsel decision |

**Evidence** is a file or test in the repository, or a command run on 5 December 2026. **Phase** is the roadmap phase in [PRODUCTION_ROADMAP.md](PRODUCTION_ROADMAP.md).

## Customer (Android app)

| Capability | Status | Evidence / gap | Phase |
|---|---|---|---|
| Browse shops and products, multi-shop cart | **Ready** | Production endpoints; `phase2`, `discovery` tests | — |
| Search (Arabic normalised) | **Ready** | `discovery` tests, `DISCOVERY_AND_ADDRESSES.md` | — |
| Saved addresses | Partial | Text is real; coordinates are synthetic points (`customer_addresses.dart:213`) | F4d |
| Delivery fee quote | Partial | `POST /api/quotes` is production code, but no road provider is configured or verified; mock roads are refused outside test | F4a–b |
| Place a COD order | **Sandbox only** | `orders.ts:51-52`, `isSandbox:true` at `:88` | F3b |
| Track order, confirm receipt | Sandbox only | `sandbox-delivery-acknowledgement` | F3f |
| Cancel whole order | Partial | The request is production code; handling, restock and return are sandbox | F3g |
| Return or dispute | Sandbox only | `recovery.ts:55` | F3g |
| Sign-up with phone code, password recovery | **Sandbox only** | `accounts.ts:19-21,40`: 503 outside test | F5a–b |
| Sign-in, sessions | Partial | Works; memory-only token, re-login after the app is killed | F5d |
| Account deletion | **Missing** | No code; a Play requirement | F5e |
| Push notifications | Missing | No FCM | F6f |
| In-app notices and chat | Sandbox only | `order-notices.ts:17`, `chat.ts:20` | F3i / owner |
| Support requests | Partial | Production code, off until the owner decides retention (`support.ts:19-20`) | Owner D7 |
| Basemap and pin drop | Missing | No tiles, no pin picker | F4d–e |

## Rider (Android app)

| Capability | Status | Evidence / gap | Phase |
|---|---|---|---|
| Sign in, go online and offline with location consent | Partial | Server endpoint is production code (`controls.ts:121-129`); no device GPS | F4c |
| Device GPS | **Missing** | Only `SIMULATED_POSITION` (`connected_rider.dart:26`) | F4c |
| Receive and accept offers | Partial | Dispatch is production code behind `LOGISTICS_DISPATCH_ENABLED`, but no real orders exist; foreground only | F3d, F6f |
| Pay the shop and record it at pickup | Sandbox only | Funding claims and pickup acknowledgements | F3e |
| Deliver and collect COD | Sandbox only | Delivery statements and completion | F3f |
| Return goods to shops | Sandbox only | Recovery | F3g |
| Commission statement and payment | Sandbox only | `settlements.ts:43-50` | F3h |
| Navigation | Missing | No basemap or deep link | F4e–f |

## Shop (portal `/merchant`)

| Capability | Status | Evidence / gap | Phase |
|---|---|---|---|
| Products, prices, stock, images (with staff review) | **Ready** | `ADMIN_MANAGEMENT.md`, `PRODUCT_IMAGES.md`, tests | — |
| Open and close branch, preparation time | **Ready** | `quality` tests | — |
| Accept, prepare, ready | **Sandbox only** | `orders.ts:182` | F3c |
| Confirm payment received from the Rider and the handover | Sandbox only | Custody declarations | F3e |
| Accept or refuse returns | Sandbox only | Recovery | F3g |
| Two-step sign-in | Partial | Available; not required for shops | F5f |
| Pharmacy | **Blocked by design** | Hidden from customers until legal review | Owner / counsel |

## Staff (portal)

| Capability | Status | Evidence / gap | Phase |
|---|---|---|---|
| Regions, shops, branches, Riders, tariffs, limits | **Ready** | `ADMIN_MANAGEMENT.md`; production endpoints | — |
| Accounts, setup codes, disable | **Ready** | `ACCOUNTS.md` | — |
| Staff two-step sign-in | Partial | Enforced only when `NODE_ENV=production` exactly; no startup check | **F1a** |
| Overview and audit log | Partial | Works; audit rows have no IP or user agent; DELETE still possible by the app login | F2a, P2-10 |
| Automatic and manual dispatch | Partial | Production code; no real orders; worker in every instance | F3d |
| Cancellations, returns, disputes | Sandbox only | | F3g |
| Settlement closing, two-person adjustments, reports | Sandbox only | | F3h |
| Support desk | Partial | Off until the retention decision | Owner D7 |

## Platform and operations

| Area | Status | Evidence / gap | Phase |
|---|---|---|---|
| Build, lint, unit and integration tests | Partial | Local run, 5 Dec 2026: build and lint pass; Flutter 116 + 54 + 16 pass; portal 85 pass; root and domain 16 pass; API integration 594/596. The 2 failures come from a race in one test (P2-12, failed 4 of 9 runs alone). GitHub Actions green on `main` (3 Dec) | F1g |
| Configuration validation at startup | Missing | `env.ts` only loads `.env` | **F1a** |
| Proxy and client IP | Partial | `trust proxy` loopback only | F1b |
| Security headers | Missing | No helmet; no portal `headers()` | F1c |
| Logs, request IDs, error tracking | Missing | Only a startup error log | F1d, F7 |
| Database roles (least privilege) | **Missing** | App is the owner; no GRANTs | F2a–b |
| Production ledger integrity | Missing | No writers, no CHECKs or triggers on production money tables | F2d, F3a |
| Sandbox isolation from real rows | Partial | Sandbox gates fail closed in code; sandbox triggers are attached to core tables | F2c |
| Migrations | **Ready** | Forward-only; drift checker OK (49/49 on both local DBs, 5 Dec) | — |
| Concurrency and idempotency | **Ready** (single instance) | SERIALIZABLE, advisory locks, receipts; load tests | P2-04 for multiple instances |
| Rate limits | Partial | In-memory, per process | F5c |
| Containers, proxy, TLS | Missing | No Dockerfile or proxy config | F7 |
| Backups and restore | **Missing** | None | F7 |
| Monitoring and alerts | Missing | None | F7 |
| Staging environment | Missing | None | F7, owner D1 |
| CI security scanning, Android build in CI | Missing | `.github/` has workflows only; web build only | F6d, F7 |
| Retention jobs | Partial | GPS and quote purge only inside the optional dispatch tick | F8 |
| Load on a real server | Missing | Measured only on a developer PC | F9 |
| Device and TalkBack testing | Missing | Only automated widget checks at 360 px and 200% text | F6, F9 |

## Android release

| Item | Status | Evidence | Phase |
|---|---|---|---|
| Application IDs | **Missing** | `com.example.*` | F6a, owner D6 |
| Release signing | **Missing** | Debug key | F6b |
| Names, icons, splash | Missing | Preview labels, default icon | F6c |
| SDK levels pinned | Missing | Flutter defaults | F6c |
| Cleartext blocked in release | **Ready** | Debug-only network config | — |
| API base URL safety | Partial | HTTPS validated; loopback default | F1f |
| Privacy policy, data safety, account deletion | Missing | | F5e, F6g, F8 |
| Play closed test (12 testers × 14 days for a new personal account) | Owner | EXTERNAL_SERVICES §10 | F9 |

## Legal and business

| Item | Status | Phase |
|---|---|---|
| Commission and delivery prices, cash limit, liabilities, accounting week (decisions 1–8) | **Owner** | F3 |
| Data-protection licence and transfer permits (Law 151/2020, regulations of November 2025) | **Owner / counsel** | F8 |
| Terms, privacy notice, Rider contractor terms, return policy | Missing | F8 |
| Retention periods (decisions 10–11) | Owner | F8 |
| Pharmacy | Blocked by design | — |
| Real payments, transfers and refunds | **Blocked by design** (COD launch) | — |

## Overall

| Dimension | Status |
|---|---|
| Demo completeness (synthetic) | High: documented in `PRELAUNCH_ACCEPTANCE.md` |
| Real COD order end-to-end | **Not possible today** (P0-01 … P0-03) |
| Security foundations | Strong at the application level; database privilege separation, configuration validation and operations are missing |
| Infrastructure | Not started |
| Android publishability | Not ready |
| **Production ready?** | **No.** Earliest realistic order: F1 → F2 → F3 + F4 + F5 → F6 + F7 → F8 → F9, with owner decisions D1–D8 |
