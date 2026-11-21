# Phase 2 results — 2026-11-21

Branch: `codex/phase-2-catalog-master-orders`, based on merged Phase 1 main commit `4778d74`. Scope is Phase 2 only. The admin UI remains a static shell. No live checkout, real payments, routing, dispatch, merchant transfers, refunds or mobile work is included.

## Delivered behavior

- Customer catalog discovery and active, approved product reads; branch/region-scoped merchant/admin product creation and updates. Product approval defaults false; only region/global admins approve. Pharmacy ordering remains blocked.
- One private versioned cart per customer, any number of branches/vendors in its active region, current availability/stock checks, acknowledged server prices and no client-supplied ownership or prices. Carts do not reserve stock.
- Test-only atomic creation of one sandbox master order, one vendor order per branch and immutable item snapshots. Inventory deductions, cart consumption, audit and actor-scoped idempotency commit together; race tests prevent duplicate orders, duplicate deductions and overselling.
- Server preparation sequence PENDING → ACCEPTED → PREPARING → READY, object permissions, optimistic versions and master confirmation only when every vendor is accepted/preparing/ready. No public master-status setter or pickup/delivery mutation.
- Owned whole-order cancellation requests with one active request, original state/suborder snapshots, preparation freeze, duplicate/race handling and no invented refunds/stock returns. Delivered/cancelled/disputed master history and picked-up suborders remain intact.
- Explicit live-checkout closure: normal production/development order creation returns 503. Tests require NODE_ENV=test, PHASE2_TEST_CHECKOUT=true and a dedicated `_test` database; orders are labelled isSandbox=true. Non-sandbox preparation also remains blocked until Phase 3 validated-quote integration. No zero/default fee is presented as a real delivery quote.

## Commands and outcomes

Environment: Windows, Node.js 24.18.0, pinned pnpm 10.16.1, Prisma 6.19.3, existing PostgreSQL 18.7. Credentials remain in the ignored local `.env`; no account or commercial inventory was seeded in development.

| Check actually run | Result |
|---|---|
| `corepack pnpm install --frozen-lockfile` | Passed; no dependency additions |
| `corepack pnpm db:validate` / `db:generate` | Valid schema; client generated |
| `corepack pnpm db:migrate` | Phase 2 migration applied to development DB |
| `corepack pnpm db:migrate:test` | Phase 2 migration applied to test DB |
| `corepack pnpm build` | Nest API and Next admin production builds passed |
| `corepack pnpm lint` | Both TypeScript checks passed; admin route types generated |
| `corepack pnpm test` | 52 passed: 8 domain + 15 Phase 1 + 21 Phase 2 + 8 order-discovery integration tests; 0 failures/skips |
| `node apps/api/scripts/prisma.mjs migrate status` and `--test` variant | Both databases current; two migrations applied |
| `node apps/api/scripts/prisma.mjs migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code` and `--test` variant | No schema difference in either database |
| Read-only PostgreSQL catalog inspection on both DBs | Snapshot trigger enabled and all five new CHECK constraints validated |
| `python scripts/check_repo.py` | Repository integrity and domain/brand checks passed |
| `git diff --check` | Passed; only Windows LF/CRLF notices |

Integration tests cover 1/4/30 distinct vendors, multi-item branch grouping, concurrent same-key retries, actor key isolation, different-key cart consumption, final-item stock competition, inventory correction versus checkout, all-or-nothing failures, price-change acknowledgement, SQL snapshot immutability, stale versions, product/region/approval restrictions, private carts, staff/merchant/customer permissions, sequential and conflicting vendor states, disputed sibling handling, whole-order cancellation, partial pickup, delivery, cancellation/preparation races and production/test-mode checkout boundaries. Later operational states in cancellation tests are seeded directly in the isolated test database, not reached through newly enabled dispatch or payment APIs.

The first integration pass exposed two HTTP 500 failures when explicit PostgreSQL row locks encountered serialization conflicts. Prisma wraps those failures as P2010 with SQLSTATE 40001/40P01 rather than P2034. Added bounded retries/backoff for both forms and reran successfully. Initial failing runs are not counted as passes. A review also prevented disputed siblings from counting as accepted and preserved disputed master status during cancellation requests.

The first hosted Linux/Node 22 CI run passed installation, validation, build, lint and all 21 Phase 2 tests, but its Phase 1 concurrent vendor-create regression exhausted the short retries for one duplicate request. Added an actor/key transaction-scoped advisory lock before receipt lookup/business writes and bounded exponential backoff so duplicate requests wait for the winner instead of repeatedly competing with it. The original failing CI run is not counted as a pass; subsequent checks are reported on the PR.

Before publication, removed a trailing blank line from the new migration. Verified its original checksum in both local databases before synchronizing only this unpublished migration's formatting checksum; no schema or business rows changed. Migration files now use explicit LF attributes for stable Windows/Linux checkouts.

## PR #2 review follow-up: order discovery

PR #2 review follow-up adds `GET /api/orders` and `GET /api/vendor-orders` with bounded cursor pagination, separate status enums and stable newest-first ordering. History returns safe summaries; merchant incoming orders return only permitted branch snapshots and a minimal parent status/cancellation flag. Shared master/branch scope helpers prevent list/detail role drift. Admin vendor lists additionally require both branch and parent regions for inconsistent legacy rows. No new schema or checkout activation is involved. Eight PostgreSQL/HTTP tests cover pagination, ties, filtering, ownership/region/branch isolation, cursor reuse after revoked grants, invalid inputs, unauthorized roles, response privacy and newer inserts between pages. API fields and cursor contracts are documented in `PHASE2.md`.

Review limitation: status changes between pages can change filter membership; clients should refresh operational lists. Vendor timestamps refer to the existing parent creation instant because VendorOrder has no separate creation column. Pagination limits result pages, not the number of vendors in a master order.

## Remaining risks and deployment limits

- Phase 3 must implement and validate real vehicle/road-route pricing and quote binding before exposing final checkout or live preparation. Changing an environment variable is not a production activation procedure.
- Inventory deductions are tested only in the sandbox. Production reservation expiry/recovery, replenishment policy and quote/cart expiry require review before launch. Cancellation requests do not restock without confirmed physical resolution.
- Phase 5 still owns return eligibility, disputes, verified refund transfers, operational notifications and final financial/physical cancellation closure. This phase records/fences requests without implementing those policies.
- New legacy products default to unapproved with zero recorded stock; operators must enter reviewed inventory/approval. The migration fails on invalid old negative prices, quantities or item-total discrepancies rather than rewriting commercial history.
- Integer money is intentionally limited to PostgreSQL Int range, with explicit rejection on overflow. There is no vendor-count cap, but very large carts still need performance/abuse/operational policy before public launch; transactions have bounded timeouts/retries.
- Existing Phase 1 production identity gaps (verification/recovery/MFA/shared abuse controls) and the unimplemented management UI remain. No product-law/pharmacist approval is inferred; pharmacy customer flows are disabled.
- Local Windows checks were run. Docker, browser UI flows and production deployment were not tested. Hosted CI results belong to the pull request checks and are not inferred from local success.
- Migration/rollback notes are in `PHASE2.md`. The new snapshot trigger and cancellation freeze must be preserved when rolling back application code; use a reviewed forward fix or verified backup/restore rather than silently dropping data/protection.

No automatic merge is authorized or performed.
