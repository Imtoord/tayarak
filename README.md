# طيارك | Tayarak — Codex Starter Repository

**Status:** Latest verified main `3ba1d55` includes owner-merged PR10–29 after Phases1–3, A1/A2 and B1/B2. PR30 onward contain stacked review work for sandbox finance, custody, connected clients and local verification; see the [durable execution tracker](docs/AUTONOMOUS_EXECUTION.md) and [exact current machine state](docs/AUTONOMOUS_EXECUTION_STATE.json). These increments do not mean the master plan is complete. Live checkout, real transfers, real device GPS and production rollout remain disabled.

An Egyptian hyperlocal platform starting in **one configurable markaz** (not hard-coded to a particular city), designed to expand to more centers. One customer checkout may include items from **any number of vendors**: restaurants, pharmacies, groceries, bakeries, and others.

## Decisions already agreed
- Every delivery rider is independent, using a **bicycle / motorcycle / tuk-tuk / car**.
- Customers see **vehicle-specific delivery prices** before they confirm.
- Platform's **commission % by vehicle class** is editable in admin and recorded at order time.
- Riders settle platform commission **weekly or monthly**; this is **separate** from merchant payments.
- For COD, the **rider pays each merchant directly at pickup**, then collects the customer payment on delivery; track these as separate events. Rider cash exposure is a critical risk requiring operational limits.
- Customers may request **cancellation of the entire multi-vendor order** at any stage. After pickup, returns/refunds/disputes must be resolved; never promise a refund that a vendor has not approved or paid.
- **Cash on delivery is default**; InstaPay and Vodafone Cash are optional, verified before marking payment complete. Funding the rider's purchases when the customer prepays digitally is an **unresolved operational issue**; do not enable live digital checkout before a tested settlement/funding policy.
- Full admin control of riders, merchant orders, money, active/inactive state, reports, and audit logs.
- No artificial maximum of 3 stores. For technical/operational limits, route calculation may be broken into batches or an order may need multiple trips after customer approval.

## Stack (starter assumptions)
- API: Node.js 22+, NestJS 11, TypeScript; PostgreSQL + Prisma 6; Redis/BullMQ to be added as needed.
- Admin/merchant dashboard: Next.js 15, TypeScript; Arabic RTL-ready.
- Customer/rider mobile apps: Flutter Android/web demo foundations; no live ordering or GPS collection.
- Routes: GraphHopper road-matrix adapter behind a provider abstraction; mocked protocol tests pass, live vehicle profiles/coverage remain unverified. No straight-line distance may be used as billed road distance.
- Currency: EGP; store money as **integer piasters**, distance as **integer meters**.

## Quick start
To see the whole offline demo with synthetic data, run `corepack pnpm demo` after the setup below. The Arabic guide is [docs/RUNBOOK_AR.md](docs/RUNBOOK_AR.md), and [docs/PRELAUNCH_ACCEPTANCE.md](docs/PRELAUNCH_ACCEPTANCE.md) lists what is complete, simulated, missing or reserved for launch.

Requires Node.js 22+, pnpm 10 and PostgreSQL (an existing service or optional Docker). Follow `docs/DATABASE.md` to create the dedicated app login and separate development/test databases first.

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
# Set local database credentials in .env before continuing.
pnpm db:validate
pnpm db:migrate
pnpm db:migrate:test
pnpm build
pnpm lint
pnpm test
pnpm dev:api             # API at http://localhost:3001/api/health
# separate terminal
pnpm dev:admin           # http://localhost:3000
pnpm test:pricing        # independent pricing unit tests
python scripts/check_repo.py
```

Windows PowerShell: `Copy-Item .env.example .env`; use `corepack pnpm` if PATH selects a different pnpm version. The API health route is process liveness; `/api/ready` checks migrated PostgreSQL. Redis is unused.

Optional Docker: set `POSTGRES_PASSWORD` locally before `docker compose up -d postgres`; see the database guide for test database creation and existing-port conflicts. Never commit `.env`.

## Read these before coding
1. `AGENTS.md` — Codex project rules.
2. `docs/PRODUCT.md` — user-facing scope and business rules.
3. `docs/ARCHITECTURE.md` and `docs/DOMAIN_MODEL.md` — module boundaries and proposed data model.
4. `docs/WORKFLOWS.md` — delivery, COD settlement, cancellation, returns.
5. `PLANS.md` and `PROMPTS.md` — the exact next Codex task and acceptance criteria.

## Validation
`pnpm test` includes pricing/settlement unit tests and real PostgreSQL/HTTP integration suites for Phases 1–3. Tests cover 1/4/30 vendors, authentication/ownership, inventory races, immutable snapshots, order discovery, cancellation, all vehicle types, routing failures, shared routes, capacity/cash/detour limits, offer expiry and concurrent acceptance. Routing is explicitly mocked, not represented as live integration. Missing test database configuration is an error. Normal startup never enables sandbox checkout. See the phase results documents for commands actually run.

## Publishing to GitHub (owner: Imtoord)
1. Create a **private** empty GitHub repository, e.g. `tayarak` (avoid the "initialize README" option).
2. Unzip this starter, open terminal inside its folder, run:

```bash
git init
git add .
git commit -m "chore: initialize multi-service delivery foundation"
git branch -M main
git remote add origin https://github.com/Imtoord/tayarak.git
git push -u origin main
```

3. Open the repository in Codex. Paste the **first task** from `PROMPTS.md`.

**Do not put real credentials or customer records in Git.**

## What is intentionally NOT ready
- Authentication and server-side authorization exist; phone verification, recovery and MFA remain unimplemented. Separate [connected clients](docs/CONNECTED_CLIENTS.md) now read scoped operational APIs; the public map remains synthetic.
- No merchant, rider or customer app ready for live orders.
- Interactive synthetic maps exist; no real-client location tracking or payment integrations are enabled.
- No refunds or direct merchant transfers are executable in this starter.
- Example tariff prices are **not** real approved prices.

## Resume the current master assignment
Read `docs/AUTONOMOUS_EXECUTION_STATE.json`, verify actual Git/main/PR state, then follow `docs/AUTONOMOUS_EXECUTION.md`. Phases 1–3 and A1/A2/B1/B2a/B2b are merged; do not restart the historical Phase 1 prompt. Continue the first unfinished unblocked increment with tests and reviewable PRs.
