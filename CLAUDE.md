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
