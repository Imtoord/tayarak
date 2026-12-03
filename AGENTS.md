# Codex repository instructions — Tayarak | طيارك

## Your mission
Build a secure, production-oriented, Egyptian Arabic-first multi-vendor hyperlocal delivery system, starting in one configurable markaz. Read `docs/BRAND.md`, `README.md`, `docs/PRODUCT.md`, `docs/WORKFLOWS.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/CURRENT_STATE.md` before changing domain behavior.

## Non-negotiable domain rules
1. One master order can include **unlimited vendors** in the data model. Keep vendor suborders independently trackable. Never silently impose a 3-vendor cap.
2. Customer may request cancellation of the **entire master order at any time**; do not silently drop vendor suborders. A request is not equivalent to a guaranteed refund. Separate cancellation state from item return and money recovery state.
3. Riders are **independent contractors**; vehicles: BICYCLE, MOTORCYCLE, TUKTUK, CAR. Rider may be ACTIVE/INACTIVE/SUSPENDED; only available and eligible riders receive new assignments.
4. Rider pays **each merchant directly at pickup**. Record amount, proof/reference, confirmation and potential refund independently. Do not combine merchandise principal with rider delivery earnings or platform commissions.
5. Customer delivery fee depends on the **chosen eligible vehicle class**, real road-route distance across vendor stops, and admin-configured stop fees. Capture immutable pricing-rule/version and monetary snapshots at checkout.
6. Admin sets commission % per vehicle type and center. Account for platform commission **weekly or monthly per rider**; never silently collect merchant item values as commission.
7. Customer default payment = CASH_ON_DELIVERY. Optional INSTAPAY/VODAFONE_CASH are **not marked verified** based on user-uploaded receipt alone; bank/wallet confirmation and reconciliation required.
8. Refunds after cancellation are **conditional on actual accepted returns and recorded refund transfers**, with a dispute path for unavailable/refused returns. Some food/pharmacy items may be non-returnable; require jurisdiction-specific review before launch.
9. No arbitrary minimum or maximum store count; routing/provider waypoint and vehicle capacity limits need explicit handling and tests.
10. Operational pricing and driver eligibility are computed on the **server**. Never accept a client-supplied distance as trusted for a final quote. Phase 3 implements a road-provider adapter with mock protocol tests; **live routing has not been verified and live checkout remains blocked**.

## Execution discipline
- Follow `docs/CURRENT_STATE.md`. Implement small reviewable changes, no wholesale scaffold rewrite.
- For each task state what is implemented vs planned; don't assert tests passed if not run.
- Add tests for arithmetic, cancellation/refund transitions, authorization, quote snapshots, and idempotency.
- Use integer **piasters** and meters; commission basis points (0–10000). Avoid floating point money.
- All financial state changes transactional and idempotent; use immutable ledger entries, corrections via compensating entries, and audit logs.
- Separate Order vs VendorOrder vs DeliveryTrip (they are not the same thing).
- Use UTC database timestamps, with Africa/Cairo for display/settlement boundaries.
- Apply RBAC + object ownership checks: CUSTOMER, MERCHANT, RIDER, SUPPORT, FINANCE, ADMIN, SUPER_ADMIN.
- Protect GPS data and prescription uploads; obtain consent, limit access, define retention policy.
- Avoid hard-coded secrets and user data in repos. Use `.env.example` and managed secrets for deployment.
- Treat ALL third-party API webhook events as untrusted; validate signatures/idempotency.
- Add migration & rollback notes whenever changing schema.

## Tools & commands
- `corepack enable` and `pnpm install` once dependencies are available.
- `pnpm dev:api`, `pnpm dev:admin`, `pnpm build`, `pnpm lint`, `pnpm test`.
- `pnpm test:pricing` runs unit tests for currently implemented domain logic.
- `python scripts/check_repo.py` checks starter structure and agreed invariants.

## Definition of done for each phase
- Code, docs, migrations, API contract and tests match; no demo data mislabeled as live.
- Static type checking, lint, tests pass in a real installed environment (report blockers accurately).
- Changes reviewed for race conditions, cancellations after pickup, double payment, fake proof of payment, and rider cash exposure.
- No dangerous health/product purchases enabled by default; product compliance and licensed pharmacist review required for applicable medicine flows.

## Codex review focus
Prioritize money correctness, correct order ownership, permission checks, privacy of precise locations, optimistic/concurrent order status transitions, cancellation after merchant payout and actual refund verification.

## Identity
The brand is **طيارك (Tayarak)**. Use this name in UI, packages, docs and examples. Never silently change rider direct merchant payment or full-order cancellation. Any fee charged for a cancelled order requires a separately reviewed business policy and customer disclosure.
