# طيارك | Tayarak — Codex Starter Repository

**Status:** Phase 0 starter (not a launched product). A working NestJS health endpoint, a basic Next.js admin shell, a testable pricing-domain example, a proposed Prisma schema, and detailed delivery/financial workflows are included. Customer and rider mobile apps are **not built yet**.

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
- API: Node.js 22+, NestJS 11, TypeScript; PostgreSQL + Prisma proposed; Redis/BullMQ to be added as needed.
- Admin/merchant dashboard: Next.js 15, TypeScript; Arabic RTL-ready.
- Customer/rider mobile apps: Flutter planned, not scaffolded here.
- Routes: a real routing provider (Google Routes or approved alternative) **to be integrated**. No straight-line distance may be used as billed road distance.
- Currency: EGP; store money as **integer piasters**, distance as **integer meters**.

## Quick start
Requires Node.js 22+, pnpm 10, Docker (for PostgreSQL/Redis when DB integration starts).

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm dev:api             # API at http://localhost:3001/api/health
# separate terminal
pnpm dev:admin           # http://localhost:3000
pnpm test:pricing        # independent pricing unit tests
python scripts/check_repo.py
```

Windows PowerShell: `Copy-Item .env.example .env`; run the remaining commands in PowerShell. The API health route intentionally does **not** claim PostgreSQL or Redis is connected.

To start infrastructure when needed: `docker compose up -d`; put your own local secret values in `.env`. Never commit `.env`.

## Read these before coding
1. `AGENTS.md` — Codex project rules.
2. `docs/PRODUCT.md` — user-facing scope and business rules.
3. `docs/ARCHITECTURE.md` and `docs/DOMAIN_MODEL.md` — module boundaries and proposed data model.
4. `docs/WORKFLOWS.md` — delivery, COD settlement, cancellation, returns.
5. `PLANS.md` and `PROMPTS.md` — the exact next Codex task and acceptance criteria.

## Validation caveat
Run the local checks below to verify the package. Dependency installation, full build, database migrations and end-to-end verification must be completed before describing the platform as working. Full NestJS/Next.js dependency installation, build and browser-level verification must be performed **after dependency installation on your computer or CI**. The Prisma schema is a *draft* to migrate and validate, not evidence that a database is running.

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
- No real user authentication or production admin authorization yet.
- No merchant, rider or customer app ready for live orders.
- No maps, location tracking or payment integrations are enabled.
- No refunds or direct merchant transfers are executable in this starter.
- Example tariff prices are **not** real approved prices.

## First Codex task
Open `PROMPTS.md`, copy the **Phase 1** task, and give it to Codex in the repository. Codex must work in small steps and run checks.
