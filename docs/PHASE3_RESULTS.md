# Phase 3 implementation and verification — 2026-11-21

Branch: `codex/phase-3-pricing-hybrid-dispatch`, based on merged main `3850b00`. Backend scope and full contracts/setup are in [PHASE3.md](PHASE3.md). Phase 4 has not started. No automatic merge or live customer ordering is enabled.

## Implemented

- Road-provider interface and GraphHopper matrix adapter with explicit per-vehicle profiles, bounded provider blocks/timeouts and fail-closed validation. Road-based multi-start pickup planning for 1..N vendors; no geometric billing fallback.
- Immutable, expiring server quote/tariff/item/quoted-order snapshots, integer financial values, policy versions, consent and transactional stock/quote binding. Quoted sandbox checkout atomically queues dispatch.
- Durable best-first, group expansion, timeout and admin assistance; explicit rider acceptance, shared routes across complete master orders, optimistic revisions/locks and single-winner assignment.
- Region/identity/branch-scoped settings, availability, location, readiness and monitoring APIs. Vehicle/rider count, cargo, weight/volume, readiness/deadline/detour and cash exposure limits. Limit reductions retain assignments; whole cancellation revokes offers/freezes routes without money transfers or custody reassignment.

## Verification

The PostgreSQL/HTTP integration suite has 63 tests, including 19 Phase 3 tests. The independent pricing/settlement unit suite has eight tests. Together, 71 tests passed with zero failures/skips. The final rerun also includes cross-region legacy readiness isolation in the existing permissions case.

| Check | Command/result |
|---|---|
| Production builds | `corepack pnpm build` — Nest API and Next admin pass |
| Lint/type checks | `corepack pnpm lint` — API TypeScript and Next type generation/TypeScript pass |
| Domain + integration tests | `corepack pnpm test` — eight unit and 63 integration tests |
| Schema validation | `corepack pnpm db:validate` — valid |
| Client generation | `corepack pnpm db:generate` and build generation — pass |
| Migration deployment | `db:migrate`, `db:migrate:test` — third migration applied; repeated test deploy has no pending work |
| Migration history | `node apps/api/scripts/prisma.mjs [--test] migrate status` — three migrations, up to date in both databases |
| Drift | `node apps/api/scripts/prisma.mjs [--test] migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code` — no difference in either database |
| SQL integrity | All three local SHA-256 migration checksums match applied history in both databases; no unvalidated public constraints |
| Repository | `python scripts/check_repo.py` and `git diff --check` — pass |

One development migration-status invocation returned a generic schema-engine error while local commands were heavily delayed. Its isolated retry succeeded; subsequent drift, history/checksum and constraint checks succeeded. No database reset or schema push was used. Hosted CI results are reported on the PR, separately from these local checks.

The final readiness isolation regression initially failed during fixture creation because the synthetic legacy order omitted required destination coordinates. The fixture was corrected; no production validation was relaxed.

Routing tests use explicitly marked synthetic directed matrices and mocked GraphHopper HTTP payloads. They exercise 1/4/30 vendors, four vehicles, quote expiry/immutability/replay, unavailable/unknown cargo, missing/stale/malformed routes, real-road ETA ranking, explicit batching, capacity/cash/compatibility/readiness/deadline/detour failures, rider overrides/limit reduction, rejection/timeout/admin fallback, simultaneous winners/one-slot assignments, permissions/consent and cancellation races.

## Migration and rollback

`20261121000200_pricing_hybrid_dispatch` is additive and applied to separate local development and test PostgreSQL databases. Three migrations exist in total. Existing records receive no invented weights, readiness, GPS consent or tariffs; riders default offline. See PHASE3.md for forward-correction/backup guidance. Do not edit applied migration SQL or drop financial/assignment history to roll back.

## Remaining risks and launch gates

- No real credentialed GraphHopper call was made. Vehicle profile legality/coverage, actual road behavior, geography/service boundaries and production performance/cost require independent verification.
- Route optimization is a conservative heuristic; it may reject a feasible alternative and makes no global optimality claim. Very large matrices/candidate populations can exceed time/cost budgets and need measured operational limits rather than silently dropping vendors.
- Physical pickup/payment proof, COD reconciliation, custody transfer review, verified completion/assignment release and cancelled shared-route recovery remain unimplemented. Active commitments deliberately remain counted. No payment/refund settlement or Phase 4 work is included.
- Production inventory reservation/recovery, consumed quote/destination retention/redaction, encryption, distributed rate limiting, authentication hardening and incident procedures remain prerequisites. Rider GPS expires after 24 hours only when the worker is enabled; withdrawal clears it immediately.
- Backend configuration/monitoring exists; the admin dashboard is still a static shell and rider/customer apps are planned. Live customer order creation remains hard blocked even if routing/worker flags are configured.
