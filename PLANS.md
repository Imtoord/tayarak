# Implementation plan — source of truth for Codex

## Current phase: **Phase 2 — Catalog and Master Orders** (implemented and locally verified, 2026-11-21)

Phase 1 was merged into main as `4778d74`. Its results remain in `docs/PHASE1_RESULTS.md`.

Phase 2 build, lint, database validation/migrations/drift checks and all 52 tests pass locally, including eight follow-up tests for paginated customer order history and branch/region-scoped vendor discovery. Both databases have the new migration, immutable-snapshot trigger and validated constraints; discovery adds no schema changes. See `docs/PHASE2.md` for the API/test-only checkout boundary and migration/rollback notes, and `docs/PHASE2_RESULTS.md` for commands, resolved race failures and remaining risks. Phase 3 has not started; the feature branch is for PR review, without automatic merge.

### Phase 2 scope
1. Secure, branch-scoped product management with explicit administrative approval, integer prices, inventory and optimistic versions.
2. One versioned customer cart with 1..N vendors within a configured region; validate availability and price acknowledgement.
3. Atomic master/vendor/item creation, server price snapshots, stock deductions and actor-scoped idempotency; preserve all suborders.
4. Sequential vendor preparation states, optimistic concurrency and master confirmation aggregation; full-order cancellation requests without refunds or erased delivery/pickup history.
5. Keep live checkout and live preparation blocked until Phase 3 validated quotes. Exercise order creation only with explicit test mode and a dedicated test database, labelling all such orders as sandbox.
6. Integration tests for 1/4/30 vendors, duplicates, inventory/cart/state/cancellation races, permissions, unavailable/regulated products, snapshots and live-checkout closure. Run builds, type checks, all tests and DB checks; document migration/rollback.

### Phase 2 exclusions
No real payments, dispatch, routing, actual refunds, production inventory reservations, final delivery quotes, checkout UI or mobile apps. No automatic PR merge.

## Phase 1 (completed)

### Scope
1. Inspect the current starter structure, validate existing Nest/Next dependency setup, and fix only actual build/test issues.
2. Validate draft Prisma schema with installed Prisma and create a first reviewed PostgreSQL migration.
3. Add PrismaService with safe lifecycle and a DB readiness endpoint separate from liveness.
4. Add minimal authentication scaffolding, secure role model (customer/merchant/rider/admin) and region/branch scoping. Do not implement unreviewed real auth shortcuts.
5. Write tests for one master order and 1/4/30 suborders at persistence layer (do not implement public checkout yet if scope grows).
6. Update docs and migration instructions and clearly report commands actually run.

### Out of scope for this phase
Real payments, final quotes, geocoding, live dispatch, merchant cash transfers, pharmacy prescriptions, production-ready authentication UX, and mobile apps.

### Exit criteria
- `pnpm install`, `pnpm build`, `pnpm test`, `pnpm lint` pass or blockers documented accurately.
- Migrated local test database and clear instructions for bringing it up and resetting.
- Permission tests and data ownership for one customer and vendor branch.
- No fake production data or claims; role-based data restrictions exist.

## Next phases
See `docs/MVP_PHASES.md`; complete one at a time and seek product owner review of financial policy transitions.
