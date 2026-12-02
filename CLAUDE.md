# CLAUDE.md — Tayarak | طيارك

> **Owner handoff to a second engineer using Claude Code.** This file lives on the dedicated `handoff/claude-prelaunch-completion` branch. Read [docs/CLAUDE_PRELAUNCH_HANDOFF.md](docs/CLAUDE_PRELAUNCH_HANDOFF.md) **completely** before doing any work. It is the actionable owner briefing and task specification.

## Immediate execution — do not stop at a plan

1. Read `AGENTS.md`, `PLANS.md`, `README.md`, `docs/PRODUCT.md`, `docs/BRAND.md`, `docs/WORKFLOWS.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/SETTLEMENTS_AND_RETURNS.md`, `docs/SECURITY.md`, the two original `design-references/customer-home-reference-*.jpg`, `docs/AUTONOMOUS_EXECUTION_STATE.json`, `docs/DELIVERY_STACK_REVIEW.md`, and the linked handoff.
2. Examine **actual current** `git status`, main, active feature branch, stacked PRs, code, tests and database configuration. Never trust a stale README or assume that unmerged PRs are on main.
3. Preserve every owner/Codex commit and existing PR dependency. Do **not** reset a database, force push, change applied migration bytes, auto-merge, deploy, publish mobile apps or change billing.
4. Set up a safe isolated local working tree/branch and separate dev/test PostgreSQL databases; run the project using its pinned versions. Do not overwrite another engineer's local changes. Execute genuine tests and inspect actual UI wherever feasible.
5. Download **exactly five** approved UI reference repositories into the **ignored** `.local/frontend-references/` folder after checking URLs, LICENSE/NOTICE files, compatibility and disk space. These are **read-only design and implementation references**, not dependencies to execute or wholesale copy. The five URLs and commands are in the handoff.
6. Work toward **prelaunch feature completeness**: cohesive high-quality Egyptian Arabic RTL customer/rider Flutter apps and admin/merchant Next.js screens; safe synthetic multi-store delivery and operational flows; cancellations/returns/disputes; separate money and commission accounting simulations; full integration, accessibility and quality assurance. Use small reviewed feature PRs.
7. Report each slice honestly: branch/commit/PR, files, real commands, pass/fail counts, working URLs, screenshots, remaining blockers, and next action. Summarize in Egyptian Arabic.

## Strict boundaries

- **NO LAUNCH IN THIS ASSIGNMENT:** No production deployment, domain/hosting purchase, external account setup, app-store publication, public advertising, real GPS tracking, real customer transactions, PSP/wallet/bank transfers, real merchant/rider disbursements or real checkout activation. The owner will handle launch separately.
- No paid APIs/subscriptions, purchases, secret exfiltration, destructive commands, modified GitHub billing or CI bypass. Ask owner permission for irreversible operations.
- Keep sandbox/demo capability flags default-off and explicit-opt-in only. Use synthetic users, stores, rides, route data and financial fixtures.
- Pharmacy/restricted medicine orders remain gated off pending lawful policy, licensing, privacy and safety review. Do not add a real prescription checkout.
- Keep vendor goods principal, rider delivery fees, platform commissions, customer COD, merchant amounts, returns and refunds **distinct**; no fabricated payment confirmation.
- Do not claim a device, GPS provider, live route, payment, real physical handover, Android native or CI workflow was verified without actually running it.
- Never copy third-party assets/code without attribution and license review; do not execute third-party repo scripts by default.
- Coordinate with Codex's existing stacked PRs (#30–#74 at the 2026-12-01 checkpoint). Prefer a separate branch/worktree rooted at this handoff checkpoint; do not silently compete with another agent editing the same files.

**Start now:** Read the handoff; check current environment; clone/check the five references locally if network/disk permit; make the project run in isolated synthetic mode; implement the earliest safely unblocked prelaunch gap with tests and a reviewable PR. Do not give only generic suggestions. If a step cannot run, record the exact blocker and continue with safe independent work.

---

# Claude Code — Tayarak collaborator startup

You are collaborating on **طيارك / Tayarak**, an Egyptian Arabic-first, multi-vendor delivery platform. **On your first turn, read the full handoff at `docs/CLAUDE_COLLABORATOR_HANDOFF.md` and follow it.** Also read `AGENTS.md`, `PLANS.md`, `README.md`, `docs/TAYARAK_CODEX_MASTER_PROMPT.md`, `docs/PRODUCT.md`, `docs/WORKFLOWS.md`, `docs/ARCHITECTURE.md`, `docs/BRAND.md`, and the **current feature branch's** `docs/AUTONOMOUS_EXECUTION_STATE.json` and `docs/DELIVERY_STACK_REVIEW.md`. Existing project rules and safety gates take priority if anything here conflicts.

## Mission / product in one minute

A customer may build **one order from any number of local shops** (restaurants, groceries, bakeries and other appropriately approved categories). Each shop sees only its own branch order. Independent riders on bicycle/motorcycle/tuk-tuk/car accept eligible shared routes, pick up the goods from merchants, then deliver to the customer. Customer-facing Arabic is RTL; EGP amounts use integer piasters; UTC is stored and Africa/Cairo is displayed. Prices/route/authorization are server-derived. Merchant product principal, rider collections, delivery fee, platform commission, returns/refunds and settlement are **distinct**.

Stack: **NestJS/TypeScript API (`apps/api`), PostgreSQL + Prisma, Next.js admin/merchant (`apps/admin`), Flutter customer (`apps/customer`), Flutter rider (`apps/rider`), Flutter API SDK (`packages/tayarak_api`)**. Brand/source designs are already in this repository; do not replace them with unrelated templates.

## Important GitHub checkpoint (verify fresh)

As reviewed 2026-12-02: `main` last merged PR **#29** (commit `3ba1d55c3314c418be307af68eb17352b65b5c4c`), with **45 dependent unmerged PRs #30–#74**. The later stack has a **sandbox-only** complete 1/4/30-merchant customer → merchant → original rider → independently confirmed customer delivery path, 700 local tests at PR73 and green exact-head GitHub CI for PR73/74. No real payments, physical proof or production launch. The #74 stack security/test audit is **incomplete**; some earlier #48–#69 runs were historically blocked with no test steps. Migration provenance at PR68 needs external-target hash review. Read the latest handoff/tracker and GitHub before proceeding.

## First task — act in this order

1. Inspect `git status` and fetch latest refs **without destroying local work**, then read the full collaborator handoff and latest stacked state. Treat `main` as older than the complete sandbox stack.
2. Download the **five exact license-reviewed GitHub UI source references** (Flutter Samples, shadcn/ui, Radix Primitives, Headless UI, React Spectrum) at their **pinned SHAs**, using the handoff's **read-only sparse checkout** under ignored `.local/ui-references`. Do **not** install or execute their software or copy their brands/code wholesale. Confirm license files. There were old local clones, not tracked in GitHub.
3. Perform a **read-only frontend/accessibility and RTL audit** on customer, rider, merchant and admin. Use the existing Tayarak brand/images. Propose the top five focused fixes; only implement one small original UI improvement on a **new review branch** after checking integration risk.
4. Prepare **safe local execution** on a separate checked-out worktree for the latest reviewed stack. Install project-pinned dependencies, validate PostgreSQL dev/test separation and exact migration checksum history, then run build/lint/Node+Flutter tests and local API/admin/customer/rider previews as supported. An opt-in owned synthetic delivery runner and exact commands are in the handoff. Never reset an unknown/persistent DB or use real providers/payment.
5. Finish the **earliest-first PR #30–#74** security/integration/migration review, and produce a conditional merge plan; obtain successful required CI on blocked historical heads before any owner-authorized merge. Never auto-merge or deploy.

## Hard boundaries

- Keep all real checkout, fund transfers, provider sending, physical proof, restricted items and production GPS **disabled**.
- Preserve server-side RBAC/current-session and merchant/order ownership, immutable financial/custody histories, exact idempotency, and migrations. Do not assume a screenshot/payment claim verifies money or delivery.
- No paid APIs, packages, subscriptions, hosting, purchases or billing changes. No credentials in commits, logs, issues, PRs or chat.
- Never force-push, rebase shared stacked PRs, disable CI, bypass security checks, auto-merge or deploy.
- No destructive DB commands, orphan schema adoption/deletion, data reset or migration metadata rewrite without explicit owner approval.
- A sandbox client/demo is **not** Android device testing, live transaction verification or production readiness.

## Your response to the collaborator

Communicate progress in **Egyptian Arabic**. Report exact branch/commit, five reference repository pins/licenses, tests actually run (vs previously reported), screenshots only when truly captured, blockers, what is ready for code review and the **next immediate safe action**. Work within available local permissions; if a tool or environment is unavailable, say so without claiming completion.

**Read `docs/CLAUDE_COLLABORATOR_HANDOFF.md` NOW, then begin the first task.**
