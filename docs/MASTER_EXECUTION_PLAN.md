# Master execution status

Base: main `16c3538` (2026-11-21). Phase 3 is merged; PLANS previously still described its review branch. Read-only baseline: Nest/Prisma backend with three migrations and real HTTP/PostgreSQL tests; Next admin static shell; customer/rider README placeholders. No mobile SDK projects, maps, chat or payment implementation. Existing routing returns matrices, not drawable road geometry.

## Review-sized milestones

| Slice | Scope / acceptance | State |
|---|---|---|
| A | RTL Flutter home combining both supplied references; rider map/offers; Next MapLibre simulation; shared synthetic fixture; build/analyze/test and rendered evidence | First demo increment implemented; authenticated map/Directions integration next |
| B | Authenticated browse/cart/order/preparation, scoped chat, notifications; cross-order access tests | Planned after A review |
| C | Per-vendor payment arrangements, append-only balanced ledger and sandbox reconciliation; scenario matrix | Planned; finance policy review required |
| D | Full cancellation, physical custody/returns, actual refunds/disputes, safe shared-route recovery | Planned; return/loss allocation review required |
| E | Scoped rider limits, Cairo settlement periods, immutable reports/remittances | Planned |
| F | Device journeys, provider coverage, privacy/security/backup/restore and signed pilot gates | Planned |

## Decisions and dependencies

- Preserve Nest/Prisma, Next and Flutter. No schema change in A; no migration or data rollback required. Revert A application changes to roll back.
- Owner-supplied screenshots are authorized design inputs. Extract their artwork with source attribution; rebuild all text and controls accessibly instead of flattening the screen into an image. Sample city is not the configured service area.
- Demo coordinates and map layers are authored synthetic fixtures, not actual customer destinations, road geometry or billable distances. No GPS permission, API token or payment credential is needed. Public demo contains no backend data. Production geometry/provider integration remains a separate gated task.
- Demo acceptance is local simulation only; backend remains authoritative for actual feasibility. Never label local acceptance as a persisted assignment.
- Payment variants B–E in the master specification are proposed evolution of ADR-003, not permission to move money. Preserve rider-direct default until C designs reviewed arrangements.
- No real checkout, funds transfer, pharmacy commerce, production deployment or automatic PR merge. Review A before integrating dependent slices.

## Launch blockers

Verified vehicle-specific Egyptian road coverage/directions; licensed production map service; service region/boundaries; authenticated mobile journeys; GPS consent/retention; physical custody/proof/closure; inventory reservations; payment contracts/KYC/legal review; refund, failed-trip, return fee and cash-loss responsibility; phone verification/MFA; private evidence storage; monitoring/backups. Exact verification results and continuation commands are recorded in SLICE_A.md.
