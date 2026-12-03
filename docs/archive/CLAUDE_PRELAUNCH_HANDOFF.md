> **Historical document, kept as evidence. It does not describe the current `main`. The current state is in [../CURRENT_STATE.md](../CURRENT_STATE.md).**

# Tayarak — full prelaunch engineering handoff for Claude
**Updated / source snapshot:** 2026-12-02. **Repo:** https://github.com/Imtoord/tayarak. **Working branch for this handoff:** `handoff/claude-prelaunch-completion`, based on `codex/delivery-stack-review` (PR #74). **Owner goal:** complete and integrate the product **as a safe, local/staging-like synthetic system FIRST**. Production launch, real money, external providers and app stores are a **later, separate owner-approved assignment**.

## A. شرح الفكرة لصاحب المشروع بالمصري

**طيارك** منصة توصيل مصرية بتبدأ من مركز واحد قابل للتغيير وبتكبر بعدين. العميل يقدر يعمل **طلب واحد من أي عدد من المحلات** (مطاعم، سوبر ماركت، مخبز ومحلات تانية)، ويتحسب له توصيل حسب المركبة والمسافة الفعلية المناسبة للطريق. الطلب الرئيسي `MasterOrder` جواه طلب فرعي `VendorOrder` لكل فرع. كل محل يشوف طلبه بس، والمندوب المستقل يلف على المحلات ويجمع البضاعة ويوصلها للعميل.

المندوب ممكن يكون بعجلة أو موتوسيكل أو توك توك أو عربية، وكل فئة ليها سعر توصيل وشروط حمولة وعمولة قابلة للضبط من الأدمن. التوزيع **هجين**: عرض لأفضل مندوب مناسب، ثم توسيع العرض، ثم تدخل أدمن؛ كل تكليف محتاج قبول واضح من المندوب. المندوب ممكن يحمل أكتر من طلب رئيسي بس لو الحمولة والكاش والمسار والمواعيد تسمح.

فلوس البضاعة **مش هي** فلوس التوصيل **ولا** عمولة طيارك. في مسار COD المعتاد المندوب يدفع للمحل عند الاستلام ويجمع من العميل عند التسليم. أي مسارات دفع رقمية أو تحصيل عن طريق المنصة لازم تفضل **تجريبية ومقفولة** لحين سياسة تسوية حقيقية وتحقق قانوني وتقني. الإلغاء ممكن يتطلب في أي وقت، لكن الإلغاء مش معناه تلقائيًا إرجاع فلوس أو استرداد بضاعة. لازم حالات منفصلة للمرتجع والخلاف والتسوية.

الهدف الحالي لصاحبك: يخلي كل تجربة البرنامج مكتملة **من تسجيل الدخول، والتصفح والطلب، والتحضير، والشات، والتوزيع، والاستلام والتسليم، والإلغاء والمرتجعات، والتقارير، والحسابات التجريبية** بواجهات عربية ممتازة واختبارات حقيقية، وبعدها نقرر إطلاق المنتج في مهمة تانية. ممنوع إطلاق أو تحويل فلوس حقيقية من المهمة دي.

## B. What this repository actually contains

**Main stack (do not rewrite):** TypeScript/Node.js 22+, NestJS API in `apps/api`, Prisma + PostgreSQL (dedicated dev and separate test database), Next.js admin/merchant web in `apps/admin`, Flutter customer `apps/customer`, Flutter Rider `apps/rider`, shared Dart SDK in `packages/tayarak_api`. Pinned package manager: pnpm 10.16.1 via Corepack. Demo map/routing abstraction has GraphHopper matrix/route fixtures; real external routing coverage and commercial tile licenses are not verified. Times in UTC in the database and Africa/Cairo for display. Money is integer piasters, not floats.

**Brand:** read both real files `design-references/customer-home-reference-1.jpg` and `design-references/customer-home-reference-2.jpg`. Arabic RTL, Tayarak red/white with warm gold/yellow accents, Cairo/Tajawal typography, prominent search, service tiles, categories, bottom navigation and responsive accessible surfaces. The pictured city is an example; the application region must remain configurable. Never present screenshots as if rendered unless you actually captured the UI.

**Product/security reference order:** `AGENTS.md`, `README.md`, `docs/TAYARAK_CODEX_MASTER_PROMPT.md`, `docs/PRODUCT.md`, `docs/WORKFLOWS.md`, `docs/BRAND.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/SETTLEMENTS_AND_RETURNS.md`, `docs/SECURITY.md`, `docs/DATABASE.md`, `PLANS.md`, and the **latest branch's** `docs/AUTONOMOUS_EXECUTION_STATE.json`, `docs/AUTONOMOUS_EXECUTION.md`, `docs/DELIVERY_STACK_REVIEW.md`. Many `main` docs are historically dated and should not override verified code or the recent tracker.

### Verified status as of the handoff

- `main` currently ends at owner-merged PR **#29**, commit `3ba1d55c3314c418be307af68eb17352b65b5c4c`. The 45 PRs **#30–#74** are a dependency-stacked development/review chain, **not on main**. Inspect current GitHub again; these are a dated snapshot.
- `#30–#47` and `#70–#74`: the recorded exact-head CI/Flutter checks include successful runs. `#48–#69` retain historical GitHub Actions failures where **jobs had no executed steps**, linked to an earlier budget blocker; never call those tests passing or failing code. Newer Actions executions recovered, but do not infer current account billing from that.
- The newest completed synthetic milestone at PR **#73**: private Arabic RTL Customer/Rider delivery controls, independently authorized Merchant handover/Rider pickup, original Rider delivery declaration and independent original Customer confirmation, safe master completion and route progression. Verified opt-in owned scenarios of **1, 4 and 30 merchants** with all four vehicle categories in the matrix. Locally documented **700 distinct tests** (578 Node and 122 Flutter), **112 actual Next/API checks**, builds and migration verification. **Not** a real physical delivery or payments release.
- PR **#74** is a **partial** ordered code/security/conflict/migration audit. It confirmed offline merge trees of the 44 preceding PRs were conflict-free at captured SHAs, read core PR30–34 services, but remaining files, full test bodies and PR35 onward still need review. That is **not** a blanket approval to merge.
- PR #68 has a historical migration **newline/checksum provenance** risk for external environments: locally applied CRLF bytes versus possible LF history elsewhere. Do read-only target checksum inventory and stop on disagreement; never edit applied SQL or migration metadata to make it pass. Existing unknown-owner interrupted test schema must remain untouched until ownership/recovery is understood.
- All real-money, platform fee/commission recognition, real payment provider transfers, live checkout, live GPS and commercial launch flags are deliberately off. Android device/native Windows, actual Wasm runtime and real provider coverage are not verified.

**Rule of interpretation:** distinguish (a) merged main, (b) code in stacked open PRs, (c) locally verified synthetic functionality, (d) unavailable/launch-gated functionality. A feature's presence in a doc is not evidence it works.

## C. Architecture and invariants — never break these

1. One customer `MasterOrder` may include any number of separately authorized `VendorOrder` branches. No silent 3/5/30-vendor cap (1/4/30 are tests, not production limits).
2. Merchant can see only authorized branch, Rider only accepted routes/participant information, Customer only own orders, Admin/Finance/Support region- and role-scoped. RBAC **and** object ownership on every query/mutation; session revocation must kill old views, cached state and pending commands.
3. Dispatch requires original explicit Rider acceptance; safely support multi-master shared routes with cargo/capacity/cash/ETA restrictions and sibling-route preservation.
4. Current quote is server-authoritative, based on actual appropriately licensed road provider facts when live; synthetic quote is labeled and opt-in. Straight-line distance cannot be billed as real road meters.
5. Ledger: customer funds, Merchant goods principal, Rider outlay/recovery, delivery fee, platform commission, claims, liabilities, refunds and reconciliation are separate immutable/transactional concepts. Never infer verified payment from screenshots or unverified claims. Never invent a refund or remove unresolved holds.
6. Mutation guarantees: exact idempotency, independent actor acknowledgements, replays, concurrency locks, ordered state transitions, immutable audited history and privacy-safe DTOs. No arbitrary hard delete/TRUNCATE of protected evidence.
7. The initial service scope can include general stores, restaurants and grocery categories; **restricted medicine/prescription purchasing remains unavailable** pending separate legal/safety authorization.
8. No live location tracking without explicit informed consent, minimal retention and approved provider. Protect private addresses, phone numbers and order-scoped chat.

## D. Working together without overwriting Codex

- You are the **second engineer**. First run `git status --porcelain`, inspect `git remote -v`, `git branch -avv`, `git log --oneline -8`, `git fetch origin --prune`, and the open PR stack. If the checkout is dirty, **preserve it**; do not discard, stash blindly, reset or pull across changes. Inspect before starting.
- This handoff branch is an independently published entrypoint based on PR74, not a merged `main` milestone. For local experimentation use a separate Git worktree rooted here, then an isolated `claude/<focused-slice>` working branch. Do not edit Codex's active branches or submit competing PRs to `main` without coordination.
- Refresh the current stacked audit and synchronize priorities with existing PRs. Never merge a series just because git's merge-tree is clean. First finish review, individual required CI checks, migration provenance and owner integration decisions.
- Use the user's local path **only if it really exists** (earlier workstation used `E:\\tayarak` on Windows). Do not assert you can access the owner's computer if you are running in cloud. If cloud-only, use an isolated checked-out environment and provide reproducible commands for the local user.
- Request GitHub collaborator access through the repository owner if you lack permission; never request account passwords or private access tokens in chat.
- Start with actual inspection and safe local startup rather than rewriting the product.

## E. Install, run and verify locally

**Tools:** Git, Node 22+ with Corepack (project pnpm 10.16.1), Python for repository checks, PostgreSQL service, optional Docker, Flutter SDK and Chrome. On a small Windows machine (historically 8 GB RAM), run API/admin/customer/rider sequentially where possible; avoid running all builds and giant clones in parallel.

**Clone or fetch the handoff checkout (PowerShell):**

```powershell
git clone https://github.com/Imtoord/tayarak.git
cd tayarak
git fetch origin --prune
git switch --track origin/handoff/claude-prelaunch-completion
git status
```

If the repo is already cloned, skip clone and use a fresh worktree/branch rather than overwriting it. The owner must grant private repo access. If you cannot use the tracking switch, create a local branch from `origin/handoff/claude-prelaunch-completion` after confirming it exists.

**Local data safety:** Read `docs/DATABASE.md`; use the dedicated `tayarak_dev` PostgreSQL login with separate `tayarak_dev` and `tayarak_test` DBs and minimum privileges. Never connect tests to a real/customer/production DB. Copy `.env.example` to local `.env` and configure secrets locally without printing or committing them. Before any migration: compare existing schema and applied migration exact checksums (special attention to PR68 and all 39 staged migrations). Stop if not a fresh/compatible DB; no reset or blanket `prisma migrate resolve`.

```powershell
corepack enable
corepack pnpm install --frozen-lockfile
Copy-Item .env.example .env  # only if absent; edit secrets securely
corepack pnpm db:validate
corepack pnpm db:generate
# ONLY after checking dedicated dev/test DBs, migration provenance, and ownership:
corepack pnpm db:migrate
corepack pnpm db:migrate:test
corepack pnpm build
corepack pnpm lint
corepack pnpm test
python scripts/check_repo.py
```

Open separate terminals:

```powershell
corepack pnpm dev:api
# API live: http://localhost:3001/api/health ; DB readiness: http://localhost:3001/api/ready
```

```powershell
corepack pnpm dev:admin
# Admin/merchant web: http://localhost:3000
```

For Flutter work inspect actual project Flutter toolchain and lockfiles first:

```powershell
cd apps/customer
flutter pub get --enforce-lockfile
flutter run -d chrome
# in a separate session/worktree, inspect rider:
cd ..\\rider
flutter pub get --enforce-lockfile
flutter run -d chrome
```

Those commands alone do **not** enable owned synthetic finances. Read `docs/OWNED_PICKUP_SCENARIO.md`, `docs/SANDBOX_DELIVERY_CLIENTS.md` and applicable current CLI docs for precise **explicit opt-in, nonce-owned** test scenario flags, seed setup, authenticated roles and cleanup. Do not improvise flags or bypass default-off gates. Report precise URLs, verified roles, health/readiness, tests, feature-gate states and unavailable toolchains. Never share sample credentials that are actually reused real credentials.

## F. EXACTLY FIVE frontend reference repositories — download for study only

Use the **following five** sources (React/Next.js web: 3; Flutter mobile: 2):

| Repository | Why it helps Tayarak | Upstream/license guidance |
| --- | --- | --- |
| https://github.com/shadcn-ui/ui | Accessible form fields, dialogs, menus, responsive tables and admin consistency | MIT, inspect upstream LICENSE |
| https://github.com/tremorlabs/tremor | Admin finance/reports dashboards, analytics charts and table layout | Apache-2.0 with some MIT subcomponent notices; inspect upstream LICENSE/NOTICE |
| https://github.com/tailwindlabs/headlessui | Accessible dialogs, dropdowns, listboxes and keyboard interactions for React | MIT |
| https://github.com/flutter/samples | Official Flutter UI/navigation/adaptive layout samples | Read the repository's actual LICENSE and **per-sample** notices before reuse |
| https://github.com/gskinnerTeam/flutter-wonderous-app | Polished Flutter motion, typography, visual hierarchy and transitions | MIT; code/asset rights may differ, inspect them separately |

**Download without polluting the Tayarak repository:** `.local/` is git-ignored. On a capable machine, use shallow/partial clones; inspect each source's license and disk usage first. Do not execute their install scripts by default. Example PowerShell from repository root:

```powershell
New-Item -ItemType Directory -Force .local/frontend-references | Out-Null
git clone --depth 1 --filter=blob:none https://github.com/shadcn-ui/ui.git .local/frontend-references/shadcn-ui
git clone --depth 1 --filter=blob:none https://github.com/tremorlabs/tremor.git .local/frontend-references/tremor
git clone --depth 1 --filter=blob:none https://github.com/tailwindlabs/headlessui.git .local/frontend-references/headlessui
git clone --depth 1 --filter=blob:none https://github.com/flutter/samples.git .local/frontend-references/flutter-samples
git clone --depth 1 --filter=blob:none https://github.com/gskinnerTeam/flutter-wonderous-app.git .local/frontend-references/flutter-wonderous-app
```

Check whether each destination already exists before cloning; do not overwrite it. If disk/memory/network constrained, use sparse checkout of relevant example folders, or document the inability and proceed using upstream docs. Inventory upstream revision, license and what specific Tayarak screen each source informs. **Do not add five cloned projects as dependencies, Git submodules or committed source trees**; derive a coherent original Tayarak design system and preserve attribution only where licensed reuse occurs. Do not use third-party logos, unlicensed photos/fonts or other protected assets.

## G. Full product prelaunch work: implement, integrate, test — launch is later

Finish the actual working product in **reviewable vertical slices**. Do not respond with just an architecture proposal. Reuse working implementation before proposing new code. Suggested priority:

**1. Local runnable baseline and stack safety.** Run latest handoff branch in private demo mode; prove 1/4/30-vendor journey and app boot. Finish pending PR30–74 code/security/tests review in order; identify real defects, check prior billing-blocked exact heads, and create a conditional merge plan. DO NOT auto-merge. Resolve test/build/SDK/Prisma/API issues without weakening checks or changing applied migrations. Distinguish newest green CI from the historical missing CI evidence. Give owner a reproducible local runbook.

**2. Frontend excellence (first major contributor specialty).** Audit every current customer, rider, merchant and admin page. Build shared visual specs and appropriate design tokens by platform, then implement responsive **Arabic RTL** with correct Arabic/Latin bidi, EGP, Cairo times, logical spacing, navigation, touch targets, form errors, real loading/empty/offline states, retry/uncertain state, clear consent and gated feature discovery. Refine the customer home from the two *actual* provided screenshots, merchant product/order/preparation/custody, rider offers/pickups/shared route/delivery/history, and admin dispatch/finance/operations/moderation. Do not remove server authority/privacy fences to improve visual flow. Create real browser/screenshots or honest offline renders; document the difference. Check keyboard, screen readers, color contrast and accessibility.

**3. Whole-order operational journey.** Ensure a customer can sign in, browse, select any number of branches, add items to one cart, get an **accurately labeled synthetic** quote/vehicle fee, consent and checkout; merchant confirms/prepares, rider accepts independently, merchant declares pickup, original rider confirms; delivery declaration and independent original customer completion; route and siblings updated safely. Chat and scoped notifications should work without cross-order leakage. Verify cancellations at all major states, unavailable stock, COD exposure and interrupted network. Include 1/4/30-vendor, all vehicles, duplicate/race/offline/replay tests. Do not fake real provider coverage.

**4. Returns, refusal, damage/loss, disputes & support.** Implement safe, policy-configurable *synthetic* return-request workflow, branch-level goods custody and status, evidence with redaction, accepted/refused return outcomes, Rider recovery/workload adjustments, dispute/exception queues, user-support audit views and notification states. No automatic real refund, guaranteed repayment, deletion of immutable money history or assumption that goods can be returned; regulated/non-returnable categories remain gated.

**5. Finance and administration (simulation only).** Extend reviewed immutable journal/projections with fee/tariff version capture by vehicle and region, distinct COD Merchant principal vs Rider cash advances vs delivery earnings vs platform commission, explicit customer vs Merchant vs platform funding obligations, safe weekly/monthly Cairo settlement statements, adjustments/corrections and admin exception review. Build readable scoped reporting screens and reconcile 1/4/30-vendor examples. No real payouts, wallet validation or provider calls. Escalate unresolved business policies rather than guessing them.

**6. Maps, chat, notifications, profile and quality.** Make the existing sandbox road/stop map UI clear and interactive using synthetic licensed fixtures, route ordering and consented location policies. No guessed map routes called real road geometry and no live GPS without consent. Improve current order-scoped customer↔rider chat and optional customer↔merchant chat, abuse/reporting/retention safeguards, unread/reconnect states, notifications with redacted contents, rider operational profiles, merchant inventory, admin audit and scoped customer support. Avoid paid provider dependencies; keep real integration adapters disabled and document environment variables for later owner launch.

**7. End-to-end release candidate in OFFLINE/DEMO mode.** Fresh separate DB and exact migration checks, all available Nest/Postgres/domain/Next/Flutter suites, lint/types/formats, dependency/security audits, UI acceptance and browser verification, concurrency/load exercises within local safety, deterministic fixtures with cleanup, cross-role session/privacy tests, actionable unresolved-blocker list. Supply owner a README/runbook and clear **prelaunch acceptance matrix** indicating what is complete, simulated, blocked, or explicitly reserved for launch.

**Definition of done for this assignment:** A reproducibly runnable, secure **prelaunch feature-complete** Tayarak demo where Customer, Rider, Merchant and Admin can exercise their intended safe flows together; test evidence, screenshots and documentation exist; integration PRs are fully reviewed and proposed in safe order; all remaining real-world blockers are listed. **It does not mean deployed, public, handling live orders, charging or transferring real funds.**

## H. Git/PR strategy and reporting

- For each contained slice, create a focused `claude/<scope>` branch or separate worktree from the latest agreed checkpoint; open a PR targeting the agreed handoff/integration branch. Never push to another agent's active branch or automatically merge into `main`.
- Preserve `AGENTS.md` invariants; keep original migration exact bytes. New changes to schema must be forward-only with test-db proof and rollback/guard notes. The old orphan test schema is NOT yours; don't adopt or delete.
- When a long audit meets real code bugs, fix in the narrowest safe new review branch and include regression tests. Never switch security guards off, loosen required GitHub checks or falsify test counts.
- Tell the owner if account access or local devices are unavailable; keep making progress on independent permitted tasks. Do not ask for mundane preferences already specified in the source docs.

**At the end of each slice report in Egyptian Arabic:**
1. Brief product update and which screens are working now.
2. Actual branch, commit SHA, PR and files changed.
3. Commands that ran, tests passed/failed, screenshots and actual local URLs (if really running).
4. DB/migration, security, performance and license checks.
5. What is sandbox-only and what is not verified.
6. Next highest-priority unblocked task and owner decisions needed.
7. Status of the five reference repos (cloned locally or exact reason not cloned; not committed).

**First actionable instruction:** Inspect the exact source checkout, record Git/PR/run state, create safe isolated worktree, validate local PostgreSQL/schema and boot API + admin/customer/rider. Clone/check the five UI reference repos in `.local/frontend-references`. Run a real synthetic multivendor scenario, identify the first concrete gap in UX/integration/returns/finance, implement and test it in one reviewable PR. Continue toward the complete prelaunch demo; **stop before any launch step**.
