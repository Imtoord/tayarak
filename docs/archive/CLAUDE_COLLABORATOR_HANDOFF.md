> **Historical document, kept as evidence. It does not describe the current `main`. The current state is in [../CURRENT_STATE.md](../CURRENT_STATE.md).**

# Tayarak — Claude Collaborator Handoff & Frontend Mission

> Prepared 2026-12-02 for a new developer using Claude Code. **Read this together with root `CLAUDE.md`, `AGENTS.md`, `PLANS.md`, `README.md`, `docs/TAYARAK_CODEX_MASTER_PROMPT.md`, `docs/AUTONOMOUS_EXECUTION_STATE.json` and `docs/DELIVERY_STACK_REVIEW.md`.** This is an onboarding snapshot, **not** authorization to activate production features. Confirm live GitHub state before coding.

## 1. What we are building

**طيارك / Tayarak** is an Egyptian Arabic-first, multi-merchant hyperlocal delivery platform. The initial pilot operates in **one admin-configurable markaz/service zone**, extendable to more areas; never hard-code a particular town, address or city. Customer currency is **EGP**, financial database values are **integer piasters**, and dates are stored in UTC and shown in **Africa/Cairo**.

One customer order may contain goods from **1 to N merchants without an arbitrary business cap**. Each merchant receives a private `VendorOrder`; the customer sees one `MasterOrder` and one overall checkout. A rider with a **bicycle, motorcycle, tuk-tuk or car** accepts eligible assignments and makes ordered merchant pickups followed by customer delivery. Road-route distance, capacities, availability, consent and vehicle-specific pricing require server-side validation. Do not bill based on straight-line distance.

Actors: **CUSTOMER, MERCHANT, RIDER, ADMIN, SUPPORT, FINANCE, SUPER_ADMIN** with strict role, region, branch, order, session and data-scope controls. Merchant cannot read another merchant's private commerce; the original rider/customer alone can make their respective independent handover/delivery statements.

**Distinct financial paths / important product rules:**
- Cash on delivery is the default product concept; the **rider normally pays each merchant's product principal at pickup**, and collects the agreed customer amount on delivery. Merchant principal is *not* platform revenue.
- The platform's planned commission is a **share of the delivery fee, per configured vehicle policy**, settled separately from product money (weekly/monthly rider periods).
- InstaPay/Vodafone Cash are options only after independently verified reconciliation; screenshots and claims are not proof of payment.
- Other approved arrangements (customer-direct, platform collection) require separate obligations, audit, verification and settlement rules; **no real money is enabled now**.
- Whole-order cancellation is a request and does **not** imply immediate verified refunds, especially after pickup. Return, refusal, loss, recovery and disputes need explicit records and reviewed policy.
- Pharmacy/restricted goods and provider integrations require separate policy, licensing, legal and launch approval.

Authoritative domain details: `docs/PRODUCT.md`, `docs/WORKFLOWS.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/BRAND.md`, `AGENTS.md`.

## 2. Architecture and code map

| Part | Existing stack / likely path |
| --- | --- |
| API | Node.js 22+, TypeScript, **NestJS 11**, `apps/api` |
| Database | **PostgreSQL** + **Prisma 6**; forward-only tracked migrations |
| Admin + merchant web | **Next.js 15 / React / TypeScript**, `apps/admin` |
| Customer app | **Flutter**, `apps/customer` |
| Rider app | **Flutter**, `apps/rider` |
| Shared Flutter API models | `packages/tayarak_api` |
| Infrastructure | `.env.example`, local dedicated dev/test PostgreSQL; Docker optional |
| QA / operations | `scripts`, API integration tests, Flutter tests, docs execution trackers |

Redis/BullMQ may be a later addition; **Redis is not required by the present starter**. Maps have mock/road-provider abstractions; no proof of production licensed map coverage or device GPS. Existing branding is Arabic RTL. Original customer design references are in `design-references/customer-home-reference-1.jpg` and `design-references/customer-home-reference-2.jpg`; inspect them before redesigning customer UI. Never substitute generic English/LTR branding.

## 3. Verified GitHub checkpoint (recheck before acting)

At the 2026-12-02 review of `https://github.com/Imtoord/tayarak`:
- Latest **merged `main`** is PR **#29**, commit `3ba1d55c3314c418be307af68eb17352b65b5c4c` (2026-11-23).
- PRs **#30–#74 (45 open)** are a **dependent stack**, not merged. Most recent is documentation-only audit **#74**, branch `codex/delivery-stack-review`, based on **#73**.
- The pending stack includes customer sandbox funding/checkout, conservative financial ledger/reconciliation, merchant and rider **independently acknowledged sandbox pickup**, and synthetic customer **independent delivery acknowledgement/completion**, Arabic RTL connected views and multi-merchant end-to-end fixtures.
- PR **#62** verified merchant + original-rider pickup flow in a nonce-owned disposable lab. PR **#73** verified synthetic 1-, 4-, and 30-vendor checkout-to-completion, 4 vehicle classes, client privacy/session handling; reported **700 distinct local tests**, **112 running Next/API checks**, builds and no live transactions. This is **test evidence**, not real payment or physical delivery proof.
- GitHub CI **and Flutter** passed for the exact heads of **#73 and #74**. **#48–#69** still have older workflow failures with **no executed job steps** due to a historical account/budget block; do not call them successful or assume a later branch's CI covers each early head.
- **#74's PR review is incomplete**: all 44 predecessor stack bases/merge trees were audited offline with no conflict at that snapshot; core SQL/service review was only partial (#30–#34). Per-file/security/test review and rechecks after merging are pending.
- Database changes through **migration 39** are present on the latest stack; **#68 changes byte-level line-ending provenance of 20 historical migration blobs**. Local dev/test hashes passed, but external database checksum compatibility is **not established**. Never repair by resetting DB, editing applied SQL or overwriting migration metadata.
- An **old interrupted lab schema of unknown ownership** remains isolated and intentionally untouched. Do not adopt, drop, reset or broadly clean it.

**Truth in reporting:** `main` is not yet the fully integrated app. UI and complete delivery described above are **sandbox-only on unmerged branches**. No real PSP settlements, refunds, physical proof, GPS/production maps, Android device QA or launch readiness has been verified. GitHub status may change; query it before every concrete decision.

For current progress use `docs/AUTONOMOUS_EXECUTION_STATE.json` **on the latest available feature/audit branch**, not the older copy on main. Read `docs/SANDBOX_DELIVERY_CLIENTS.md` and `docs/DELIVERY_STACK_REVIEW.md` on `codex/delivery-stack-review`.

## 4. Start safely on Windows 10 / your own workstation

**Repo access:** the owner must first invite the new developer as a GitHub collaborator if access is restricted; do not ask for or share the owner's token/password. Work under the collaborator's own GitHub identity. Claude Code CLI or IDE extension should run **locally** with appropriate file/terminal permissions. Cloud Claude cannot directly run or inspect an unrelated person's Windows computer.

**Prerequisites to check, not blindly reinstall:** Git; Node.js >=22 (repo pins `pnpm@10.16.1` via Corepack); PostgreSQL on loopback; Python 3 for repo checks; Flutter >=3.50, Dart SDK per Flutter, Chrome for Flutter web. Android SDK / Visual Studio C++ are separate native-test prerequisites and are **not** claimed available. Keep heavy apps sequential on a low-memory machine.

**Get the guide onto the collaborator's machine first:**

```powershell
git clone https://github.com/Imtoord/tayarak.git
cd tayarak
# Start Claude Code here on main so it automatically reads root CLAUDE.md.
git status --short
git remote -v
git fetch origin --prune
git branch -r
```

For an existing local checkout, **inspect `git status` first** and never force-checkout, reset, clean, stash or pull over someone's changes. The full recent code lives on the **unmerged audit stack**, not main. For a safe separate trial checkout, from the repository root:

```powershell
git worktree add --detach ..\tayarak-review origin/codex/delivery-stack-review
cd ..\tayarak-review
# Read the guide from main first: it may not exist on this older feature branch.
```

If a newer reviewed stack has appeared, verify its ancestry and use that verified head instead of hard-coding #74. Do **not** fast-forward main to the stack, merge, rebase shared branches or force-push.

**Local DB provisioning:** review `docs/DATABASE.md` fully. Create dedicated `tayarak_dev` and separate `tayarak_test` (not a production DB); use a restricted app role, not the PostgreSQL administrator. Copy `.env.example` to `.env` and fill only **local** URLs/secrets; never commit or paste them into Claude/chat/PR. The test DB name must end with `_test`. Confirm host, DB names, backups, and **exact migration provenance** before applying any new migration. If target is persistent or checksum differs, STOP and ask the owner; do not run resets/`migrate resolve` or alter applied files. On Windows stop only running Tayarak API processes before Prisma generate/build/test to avoid loaded DLL EPERM issues.

**Run from the active code worktree after safe DB review:**

```powershell
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm db:validate
corepack pnpm db:generate
# Only after explicit safe target/versions/checksum review:
corepack pnpm db:migrate
corepack pnpm db:migrate:test
corepack pnpm build
corepack pnpm lint
corepack pnpm test
python scripts/check_repo.py
```

Open separate terminals for the servers:

```powershell
corepack pnpm dev:api      # http://127.0.0.1:3001/api/health
corepack pnpm dev:admin    # http://localhost:3000
```

Check `http://127.0.0.1:3001/api/ready` and avoid claiming “ready for production”: it is DB/process readiness only. Verify both apps against the expected local host and session, and do not weaken CORS/security to make an external preview work.

**Flutter apps** (prefer separate terminals and run one at a time if resources limited):

```powershell
cd apps\customer
flutter pub get
flutter analyze
flutter test
flutter run -d chrome --web-port 3100

# In a separate terminal at the repository root:
cd apps\rider
flutter pub get
flutter analyze
flutter test
flutter run -d chrome --web-port 3101
```

Check port conflicts, local API origin/CORS rules and existing Flutter lockfiles before starting. A `flutter run` web preview is not Android/mobile device verification. Never fabricate demo account credentials; see `docs/DATABASE.md` for the local operator-user creation flow if needed.

**Explicit opt-in owned synthetic end-to-end scenario** (after isolated DB/config checks):

```powershell
node apps/api/scripts/run-owned-delivery-scenario.mjs --allow --vendors=4 --vehicle=MOTORCYCLE
```

The operator uses its own nonce-scoped test schema/child process, mocked funding and road adapter, and refuses unsafe environment by design. Also verify 1 / 30 vendors and other vehicle cases using documented safe options. Do not run against persistent/production databases. Observe/record actual outcomes, unchanged public protected table counts and safe owned cleanup. Do not adopt the preexisting unknown-owner interrupted schema.

## 5. Five frontend reference repositories to download — already chosen and license-reviewed

These **same five** were previously selected and inspected by the Tayarak team (`docs/UI_REFERENCE_REPOS.md` on the latest branch). The earlier ignored `.local/ui-references` clones were in a prior local environment and **are not distributed by GitHub**. The collaborator should fetch them locally into ignored `.local/ui-references/`, at the **pinned commits**, as **read-only design/accessibility references**. No paid assets, upstream installs, scripts, CI, copied trademarks or external code pasted into Tayarak. Verify current `LICENSE` files before reuse; keep any actual copied material and attribution license-compliant. Prefer writing original Tayarak components that follow existing red/ink branding.

| Repository | Pin (commit SHA) | Stated upstream license | Useful for |
| --- | --- | --- | --- |
| [flutter/samples](https://github.com/flutter/samples) | `a5bccd247163b1017d2eb9320cf3b94a95ccfb5e` | BSD-3-Clause | Responsive centered Flutter form/layout patterns |
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | `0e5b2e621a9ee4cf6a604bbe6c5c0d5b70561eb4` | MIT | Admin/merchant cards, content hierarchy, states |
| [radix-ui/primitives](https://github.com/radix-ui/primitives) | `eb3a2b7091293e27df8f9ba906632d8daa3d81a3` | MIT | React Arabic RTL direction and logical spacing |
| [tailwindlabs/headlessui](https://github.com/tailwindlabs/headlessui) | `eea57cf46fd6767ed1059012f7073b88eb159fba` | MIT | Accessible dialogs, labeling and descriptions |
| [adobe/react-spectrum](https://github.com/adobe/react-spectrum) | `aadf9e27c03df966bc8caa4ae1d8f06d894b2aa2` | Apache-2.0 | Accessible progress, status messages, reduced motion |

The **exact files** previously reviewed are enumerated in `docs/UI_REFERENCE_REPOS.md`. To minimize disk/network usage, use partial-blob sparse checkouts, not five full working trees. Example helper in PowerShell (run from the **repo root**, after confirming `.local` is ignored):

```powershell
$refs = @(
  @{ name='flutter-samples'; repo='flutter/samples'; sha='a5bccd247163b1017d2eb9320cf3b94a95ccfb5e'; files=@('navigation_and_routing/lib/src/screens/sign_in.dart','LICENSE') },
  @{ name='shadcn-ui'; repo='shadcn-ui/ui'; sha='0e5b2e621a9ee4cf6a604bbe6c5c0d5b70561eb4'; files=@('apps/v4/registry/bases/base/ui/card.tsx','LICENSE.md') },
  @{ name='radix-primitives'; repo='radix-ui/primitives'; sha='eb3a2b7091293e27df8f9ba906632d8daa3d81a3'; files=@('packages/react/direction/src/direction.tsx','LICENSE') },
  @{ name='headlessui'; repo='tailwindlabs/headlessui'; sha='eea57cf46fd6767ed1059012f7073b88eb159fba'; files=@('packages/@headlessui-react/src/components/description/description.tsx','LICENSE') },
  @{ name='react-spectrum'; repo='adobe/react-spectrum'; sha='aadf9e27c03df966bc8caa4ae1d8f06d894b2aa2'; files=@('packages/react-aria/src/progress/useProgressBar.ts','packages/react-aria/src/live-announcer/LiveAnnouncer.tsx','LICENSE') }
)
$root = Join-Path (Get-Location) '.local/ui-references'
New-Item -Path $root -ItemType Directory -Force | Out-Null
foreach ($ref in $refs) {
  $target = Join-Path $root $ref.name
  if (Test-Path $target) {
    Write-Host "EXISTS: $target; verify pinned SHA and files manually"
    continue
  }
  git init --quiet $target
  if ($LASTEXITCODE -ne 0) { throw "git init failed: $target" }
  git -C $target remote add origin ("https://github.com/" + $ref.repo + ".git")
  git -C $target sparse-checkout init --no-cone
  git -C $target sparse-checkout set --no-cone @($ref.files)
  git -C $target -c protocol.version=2 fetch --depth=1 --filter=blob:none origin $ref.sha
  if ($LASTEXITCODE -ne 0) { throw "Pinned fetch failed: $($ref.repo); do not silently use HEAD" }
  git -C $target checkout --detach FETCH_HEAD
  if ($LASTEXITCODE -ne 0) { throw "Pinned checkout failed: $($ref.repo)" }
  $actual = (git -C $target rev-parse HEAD).Trim()
  if ($actual -ne $ref.sha) { throw "SHA mismatch: $($ref.repo)" }
  Write-Host "PINNED: $($ref.repo) $actual"
}
```

If a host rejects fetching one historical SHA, report it and ask before changing pins; do **not** silently fall back to latest. Do not run the repos' installers/scripts. Consider the 5 downloaded only after verifying all 5 SHAs and license files. Do not upload these cloned source trees to Tayarak.

## 6. What frontend work is useful next

**Start with a read-only UI/UX audit**, not a global redesign. Compare original screenshot references and existing Tayarak screens. Check:
- Customer: Egyptian Arabic home/catalog, multi-store cart/quote/review, safe opt-in sandbox checkout, active delivery timeline, cancellation and honest money status.
- Rider: available offer/acceptance, vehicle and route stops, merchant pickup, independent delivery statement, completed history and failed/uncertain retry.
- Merchant: only granted branch inventory/preparation, independent handover declaration/history, visible next actions.
- Admin: region/branch/rider/dispatch desk, permissions, finance exception review, accurate audit/holds.
- State design: RTL layout/bidi amounts and EGP, Cairo times; loading, offline, errors, denied/expired session, empty states, hold, delayed response, repeated request, completed history; privacy clearing on logout/account switch.
- Mobile widths ~320/390 px, tablet, desktop; text scale, keyboard navigation, contrast, semantics, touch targets and reduced motion.
- Unified spacing, cards, typography, loading, red/ink brand; use original components first, avoid bringing in extra UI frameworks.
- Any change affecting checkout, money, addresses, custody or status must retain server truth, current session/owner authorization and explicit consent.
- No accessibility claim based solely on static screenshots; test real widgets/routes and show before/after evidence.

Create a prioritized, **small-reviewable PR plan** focused on original code. UI-only improvements should not require a new payment/provider/dependency. Preserve license attribution if applicable. Do not use upstream reference scripts to modify Tayarak automatically.

## 7. What is still missing — and ordering

**Before merging:** finish earliest-first PR **#30–#74** code/security/test review, per-file and SQL migration verification. Re-check current branch base/SHAs/conflicts and exact-head required checks on each. Retest the historically blocked #48–#69 before owner integration (or use an explicitly reviewed equivalent required-check strategy; never bypass branch protection). For #68 read-only compare **target** migration histories/hashes first; if different, STOP. The owner must authorize each merge; do not auto-merge or deploy.

**Local integration milestone:** run API + Next admin/merchant + customer and rider Flutter web against correct isolated DBs; test whole synthetic 1/4/30 merchant cycle with no seeded pickup/delivery events, role/session changes, retries, cancellation/holds, status and history. Record actual browser/mobile vs tests. Later validate native Android on an actual configured SDK/device.

**Business/product work after stabilized integration:** returns and refused/lost goods; verified refunds/disputes and cash recovery; rider fee/commission/weekly-monthly settlement and reports; real map tile/provider coverage and consented GPS; production auth/OTP/FCM/SMS and messaging retention/moderation; observability, backups, performance and real device QA; service-area/customer support/legal/PSP/KYC/merchant/rider contracts and approved rollout. Do not enable live checkout, regulated commerce, real payments, production GPS or public deployment without separate owner and legal/provider approval.

## 8. Claude's first autonomous assignment

1. **Read all listed project instructions** and the newest GitHub PR/plan/checkpoints; preserve higher-priority `AGENTS.md` and tracked rules.
2. **Report the real state** (main vs unmerged stack, CI, schema provenance and build prerequisites). Never assume the snapshot is newer than live state.
3. **Download the five pinned UI reference repos** into ignored `.local/ui-references` using the safe sparse method above; verify all commits/licenses; don't execute untrusted dependency install scripts.
4. **Perform a scoped UI/UX audit** across all four roles and compare the actual brand screens and linked code; identify the top 5 highest-impact improvements with screenshots/verification plan.
5. **Prepare the safe local run** from a separate worktree. Check PostgreSQL and migration identity without destructive actions; run install, build, lint, tests, relevant local routes. Run the approved owned synthetic delivery scenario only on isolated disposable dev/test DBs.
6. **Complete the unfinished earliest-first pending stack review**. Prepare an ordered merge-readiness report, including red flags on #68 checksum provenance, stale required CI on #48–#69, and any actual code defects. No auto-merge; owner approval needed.
7. If time/permissions permit, implement **one narrow, original, accessible RTL frontend improvement in a new feature branch** with tests and PR (not on main, not rewriting other PR heads), then stop for owner review. Do not delay the read-only safety assessment to chase visual polish.

**No purchases, credentials in chat, production operations, billing changes, CI bypass, blanket DB resets/deletes, force-push, merges or deployments.** The owner handles payment/legal/provider approvals and PR merges.

## 9. Definition of done / report in Egyptian Arabic

Give an honest concise report:
- GitHub branch/commit/PR numbers, whether each feature is on main or pending;
- exact five reference repo names, pinned SHAs and verified license status;
- installed/missing tools (Node/pnpm/Postgres/Flutter/Chrome), actual local command outcomes and URLs;
- tests actually executed vs inherited evidence, totals and failures;
- screenshots/videos optional only when genuinely captured;
- frontend issues by severity and one proposed PR scope;
- any DB checksum discrepancy/CI gate, external blockers, and immediate next step.
Do not claim success before the test actually ran; never invent user accounts, data, provider access or real-money readiness.
