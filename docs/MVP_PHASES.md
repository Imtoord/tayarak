# Delivery plan (each phase must be reviewable)

| Phase | Deliverables | Exit checks |
|---|---|---|
| 0 Foundation (starter) | Instructions, domain docs, Nest health route, admin shell, draft Prisma models, unit pricing logic | Basic repo check, isolated pricing test, disclosure of untested dependencies |
| 1 DB & Identity | Prisma migrations, Postgres connection/health, users/roles, region/vendors/branches, seed for dev | migration up/down documented, RBAC tests |
| 2 Catalog & Master Orders | many-vendor cart, per-vendor suborders, order state machine, idempotent checkout | integration tests 1/4/30 vendors |
| 3 Pricing & Dispatch | road-provider adapter, immutable vehicle quotes, best-first/group/admin offers, shared multi-master routes, capacity/cash/detour limits, GPS consent | PostgreSQL/API + provider-mock tests; live coverage and operational launch gates remain unverified; see PHASE3.md |
| 4 Merchant Payments & COD | direct rider-to-vendor payout proof, COD receipts, controlled InstaPay/Vodafone Cash verification | ledger reconciliation and duplicate-event tests |
| 5 Full-order Cancel & Returns | request anytime, per-vendor returns, actual refunds, disputes, rider compensation rules | partial pickup scenario tests |
| 6 Rider Admin & Settlement | riders/vehicles/activation, history, commissions per type, weekly/monthly statements | finance audit & immutable past statements |
| 7 Merchant/customer/rider UX | merchant web, customer Flutter, rider Flutter, RTL Arabic screens | e2e pilot workflows |
| 8 Pilot hardening | monitoring, backup, permissions, abuse controls, legal policies, maps/payment costs | readiness checklist signed off |

The master assignment schedules reviewable slices A–F across these phases: A brings reference-based Flutter design and simulation maps forward; B adds connected journeys/chat; C extends Phase 4 with per-vendor mixed funding and sandbox ledger; D covers Phase 5; E covers Phase 6; F completes UI/security/pilot gates. A1 visual/maps demo, A2 authorized Directions and B1 authenticated client/map journeys are implemented. Chat/notifications, Android verification, real GPS/providers and C–F remain outstanding. See [execution plan](MASTER_EXECUTION_PLAN.md), [A scope/evidence](SLICE_A.md) and [connected client scope/evidence](CONNECTED_CLIENTS.md). Changes in payment or cancellation policy require explicit product owner confirmation; no live funds/checkout or automatic merge.
