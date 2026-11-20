# Implementation plan — source of truth for Codex

## Current phase: **Phase 1 — Database and identity** (implemented and locally verified, 2026-11-20)

All six steps below are complete. PostgreSQL development and test databases are migrated; API/admin builds, type checks and 23 tests pass. See `docs/PHASE1_RESULTS.md` for the exact verification record and remaining production limits, and `docs/DATABASE.md` for startup, operator accounts and rollback. No later phase has been implemented; Phase 2 is next after review.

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
