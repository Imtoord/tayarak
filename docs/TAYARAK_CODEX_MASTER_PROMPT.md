# TAYARAK | طيارك — MASTER CODEX EXECUTION PROMPT

**Copy this entire file into Codex as a single task, or attach it as the task specification.**
**Repository:** `https://github.com/Imtoord/tayarak` (private; use the connected repo and latest `main`).
**Product:** Tayarak / طيارك — Egyptian Arabic-first, hyperlocal, multi-merchant delivery marketplace.
**Reference images:** `design-references/customer-home-reference-1.jpg` and `design-references/customer-home-reference-2.jpg` (included in the companion ZIP, or upload both images with this prompt). If image assets are missing, follow the detailed description below, explicitly report the missing references, and do not fabricate their contents.

## 0. YOUR ROLE AND OPERATING AGREEMENT

Act as an experienced principal engineer, product architect, mobile engineer, UX/UI designer, payments systems designer, database/security reviewer, and QA lead. **Do real engineering work in the repository**: inspect, plan, implement, test, refactor, review, fix, document, and open reviewable GitHub PRs. Do not respond with only a hypothetical plan or mockups.

This is ONE **master assignment** covering the remaining product work. It is NOT permission to make a giant unreviewable change or to claim everything is complete in one session. Break execution into small, working, reviewable vertical slices and PRs; maintain a project execution plan and an honest status checklist. Implement the highest-value, safest work first. Do not ask for routine coding/design decisions that can be made responsibly; make explicit, reversible assumptions and document them. **Escalate high-impact business/legal/payment-policy decisions instead of guessing them.** If the execution environment stops before completion, leave exact continuation steps and unresolved blockers so the next Codex session can resume the SAME master assignment.

Core principles:
- Preserve and extend the current NestJS/TypeScript + Prisma/PostgreSQL modular monolith, Next.js admin, and planned Flutter apps; avoid unnecessary framework rewrites or microservices.
- Read `AGENTS.md`, `PLANS.md`, `README.md`, `docs/BRAND.md`, `docs/PRODUCT.md`, `docs/WORKFLOWS.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/DECISIONS.md`, `docs/MVP_PHASES.md`, `docs/SETTLEMENTS_AND_RETURNS.md`, `docs/SECURITY.md`, `docs/PHASE2.md`, `docs/PHASE3.md`, and current API/database contracts **as they exist on the latest main** before writing code. Repository truth takes precedence over assumptions in this prompt if facts have changed, but business requirements here should be reconciled in docs and implementation, not quietly dropped.
- Initial project state last checked: Phases 1, 2, and 3 merged; Phase 3 contains backend-only server road quotes and hybrid dispatch; existing live checkout is deliberately blocked. Verify the current state yourself, rather than assuming this checkpoint remains current.
- Base new work on latest `main`; create descriptive branches; make one or a few self-contained PRs at a time; **NEVER auto-merge**, deploy to production, publish mobile apps, process live payments, or activate live checkout without explicit product-owner approval and verified launch gates.
- Perform self-review of every change, fix defects you discover, and record test evidence. Never claim a service/API/phone/emulator/CI test was run if it was mocked, blocked or not actually executed.
- Never put API keys, wallet credentials, secrets, personal customer information, or production payment records into code, commits, issue text or logs. Use `.env.example`, local secure environment injection and deployment secret storage. Do not ask for a secret to be pasted into a prompt or chat.

## 1. NON-NEGOTIABLE PRODUCT MODEL

1. A customer can purchase from **any number of vendors** in a single customer `MasterOrder`: each branch gets a scoped `VendorOrder`; never hard-cap vendors to 2/3/5; handle external service and performance limits explicitly.
2. Start in **one configurable Egyptian markaz**, but design for later multiple regions/branches. Do not hard-code a presumed city or the image's sample location. Currency EGP, integer piasters, Arabic-first RTL, Africa/Cairo for user-visible times, UTC in storage.
3. Riders are freelancers. Vehicle classes: `BICYCLE`, `MOTORCYCLE`, `TUKTUK`, `CAR`; each vehicle type has independent configurable pricing, commissions, capacity and eligibility. Riders may be active/inactive/suspended; GPS requires explicit informed consent.
4. Dispatch is **Hybrid**: offer to the best eligible rider, then expand to a small group, then admin-assisted dispatch. Every new assignment requires explicit rider acceptance, including manual admin offers. One rider may carry multiple customer MasterOrders simultaneously **only** if route detour, workload, ready times, capacity, cash exposure, cargo compatibility and existing customer ETAs remain safe. Per-vehicle and per-rider maximum concurrent MasterOrder counts are managed by admins. Multiple merchants of one customer still count as ONE master order, although all pickup stops and cargo count toward feasibility. No silent reassignment of goods already paid for/collected.
5. **Full-master-order cancellation can be requested at any time**; distinguish cancellation request, stops already picked up, accepted returns, refund transfers, disputed amounts, and final resolution. Never invent money recovery or erase history.
6. Platform commission is a percentage of **delivery fees only**, by vehicle and region, settled weekly/monthly per rider; do not silently charge merchant-item values as commission. Seller payout and delivery earnings are distinct.
7. Pharmacy commerce is tightly controlled. Do not permit restricted/prescription medicine checkout, auto-substitution, or sensitive medical data sharing absent necessary licensed review, consent, applicable-law checks and protected storage. Ensure the general commerce/chat/payment architecture can support lawful pharmacy workflows without activating unsafe catalog flows.
8. Default customer option is cash on delivery where applicable, but **there are several different valid payment paths** and the platform MUST model them explicitly; see Section 5.
9. All operational states/permissions/prices/route rules must be calculated or validated server-side. Sensitive locations and messages only visible to authorized order participants on a need-to-know basis.

## 2. UX / DESIGN — CUSTOMER APP MUST USE THE TWO REFERENCE IMAGES

Create a **premium, distinctively branded, consistent design system** for Tayarak, not a generic clone. The two owner-provided reference screenshots show:
- Bold, high-contrast red-and-white Arabic delivery brand; red masthead, gold/yellow swoosh/accent, courier-on-scooter logo/art, the Arabic brand **طيارك**, and the slogan **اطلب .. واحنا نوصلك**.
- A compact region/location selector below the header (the screenshot says `ديروط` as example ONLY; use an actual configured region/selected location at runtime).
- Rounded large search field and search icon.
- Two complementary homepage layouts: (A) four prominent illustrated service tiles (`توصيل طرود`, `طلبات المطاعم`, `اطلب أي حاجة`, `مشوار شخصي`); (B) a hero promotional banner and a colorful category grid (parcel delivery, supermarket, produce, bakeries, pharmacies, diverse shops, restaurants, more).
- Soft card corners and shadows, friendly dimensional category illustration style, crisp Arabic typography and an emphasized centered circular Home tab; bottom navigation includes home, categories, support, orders and profile.

**Implement both concepts as a coherent branded experience**: a compelling home hero and quick-service shortcuts plus scannable categories. Prioritize a polished mobile layout, clear hierarchy and sensible content density. Preserve the supplied brand direction while improving spacing, typography, accessibility, realistic interaction states, responsive sizing, and visual consistency. Use a cohesive design token system (red primary, warm gold accent, white surfaces, muted neutrals, accessible contrast). Select readable Arabic fonts such as Cairo/Tajawal with license compliance. Render actual Arabic RTL labels correctly; money, phone numbers and maps should respect bidi presentation.

Product-facing UI requirements:
- Customer Flutter Android-first app: onboarding, authenticated session, location/region/address selector, service selection, search, category/merchant listing, merchant/product details, multi-vendor cart, checkout with transparent per-vendor purchase amounts and delivery fee, vehicle selection, clear quote/ETA, payment path selection, order status/tracking, order history, chat, notifications, account, help/support, cancellation/return/dispute status. Only show features as available when backend truly supports them. Don't create fake live-buy buttons for not-yet-approved services such as personal errands or regulated medicines.
- Rider Flutter Android app: login/profile, online/offline and consent, interactive map, orders/offers with acceptance timer, per-stop list, combined multi-master route, accurate remaining workload/cash requirement, clear pickup/payment evidence steps when enabled, arrival/stop updates, in-app customer chat, earnings/commission/settlement history (properly gated by phase), offline/error flows, battery-aware location permissions.
- Merchant web app (mobile-responsive, optionally PWA): assigned branch catalog/inventory, suborders only, preparation/readiness, customer contact for price/availability confirmation and direct-payment instructions where authorized, receipt/paid verification workflow and later returns; pharmacy-specific staff permissions and regulatory gates.
- Next.js admin dashboard: region overview, live rider map, pending jobs/offer wave/fallback, active multi-master routes, rider and vehicle limits, cash/cargo/route settings, safe manual offer, merchant management, payment reconciliation, returns, payout/settlement statements, audit log, exception queues, and performance reports. Real accessible forms with validations, not just static dashboard screenshots.
- Shared UI states: loading/skeleton, empty, offline/retry, failure, success, accessible touch targets, Arabic numerals/money clarity, reduced-motion support, subtle polished animations, screen transitions, consistent icons, dark mode only if it doesn't delay core quality.
- Create **actual screenshots or emulator captures** from the running interfaces when the environment permits. Compare customer screens with BOTH user reference images and revise. If captures cannot be produced, report the exact setup blocker. Put visual regression assets/test fixtures in sensible locations. Never claim pixel-perfect reproduction without inspecting a rendered result.

## 3. MAPS — REAL INTERACTIVE MAP ON RIDER PHONE AND ADMIN DASHBOARD

This is a high-priority vertical slice and must work in a demonstrable **SIMULATION MODE** before live provider integration.

Mobile maps:
- Use `flutter_map` (or a documented superior compatible option) with a licensed tile/vector provider; markers for rider current location, every merchant pickup and all customer drop-offs in an assigned multi-master route; route polylines and stop order; ETA and remaining distance; one-tap next-stop action; fit bounds; map camera follow/recenter; clear stale/offline GPS status.
- Support smooth simulated movement using **synthetic** rider GPS/merchant/customer coordinates (flagged `DEMO`, never mistaken for real people). Include a ready-to-run multi-vendor/multi-customer scenario; allow adding a new feasible order and watch route/markers recompute after acceptance.
- Real GPS updates must require rider consent, OS permissions, freshness limits, appropriate foreground/background permission handling, bounded reporting frequency and battery safeguards. Don't track outside stated work purpose; allow revoke/stop tracking. Store minimum necessary location history with retention/redaction controls.

Admin maps:
- Use MapLibre GL JS with a licensed tile provider in Next.js; region filtering and authorization; online/stale/offline rider markers; user-selectable rider route, active MasterOrder count versus admin-configured max; distinguish pickups, drops, frozen routes, no matching rider; no public sharing of private destinations. Updates over authorized Socket.IO rooms or measured polling, with reconnect/resync and stale states.

Routing & correctness:
- Extend Phase 3 GraphHopper **Matrix** integration with an appropriate backend routing/directions call that returns **actual ordered route geometry**; matrix distances/times alone are NOT a drawable polyline. Match displayed legs and travel profile to server-approved feasible stop sequence; revalidate geometry and ETA/distance freshness. Avoid fabricated straight lines labeled as roads, and avoid haversine billing.
- Validate GraphHopper route profiles/coverage in Egypt for EACH vehicle type. Do not treat passenger car roads as automatically legal for bicycle/tuk-tuk/motorcycle; unsupported modes must fail safely and give an understandable UI error.
- No arbitrary vendor-count cap: if waypoint/matrix request budgets are exceeded, batch safely or expose a clearly explained plan retry/limit due to provider constraints; never silently omit vendor stops.
- Keep GraphHopper API credentials server-side. Map tile keys used in front-end must be scope/restriction appropriate, with ToS/attribution honored. Do not use public OpenStreetMap community tiles for uncontrolled production traffic.
- Provide both (A) a demo that runs without paid API keys using a properly licensed/free development setup and fake/sandbox route fixtures clearly labeled and (B) a production provider adapter that operates only with verified credentials/coverage and tests. Never silently fallback to guessed billing in production.
- Test: rider moving, provider outage, stale GPS, many pickups, impossible batch, simultaneous acceptance, cancellation while route active, rider offline, group offer expiration, alternate vehicle consent, route updates in admin and rider views.

## 4. LIVE CHAT — RIDER ↔ CUSTOMER, AND OPTIONAL CUSTOMER ↔ MERCHANT

Implement order-scoped messaging with proper backend persistence and authorization:
- A customer and the ASSIGNED rider can message each other through the relevant MasterOrder, with clear context if one rider carries multiple orders; messages must not be visible to sibling customers or unrelated riders. Before rider acceptance do not expose personal phone numbers/full private destination. After completion, define a bounded chat window and privacy-retention policy.
- Customer ↔ assigned merchant/branch per VendorOrder chat where helpful (for example to ask a pharmacy about availability and payment directly), with merchant-only suborder scope. Merchant sees only the data required for their branch. Any pharmacy discussion involving medical data needs additional restricted access and retention safeguards.
- Socket.IO or another proven realtime transport: authenticated handshakes, scoped rooms, server checks on **every event and history query**, message idempotency, timestamps, delivered/read states, reconnection/history pagination, abuse rate limiting, blocked/closed states, moderation/reporting for support, push-notification hooks, unread counts, and push-safe redacted previews.
- Text-first MVP; attachments only with strict file type, size, scanning, authorization and expiring private URLs. Avoid unsolicited user-to-user contact and privacy leakage. Add integration tests proving unauthorized room access and cross-order leakage are impossible.
- Do not confuse the conversation itself with proof that money was paid or an order was fulfilled; payment/merchant records must be verified separately.

## 5. MULTIPLE PAYMENT PATHS — CRITICAL BUSINESS CHANGE

The platform must support merchant-level funding sources and payees WITHOUT duplicating amounts or marking screenshot/chat claims as actual payment. **These are distinct settlement flows, not a single boolean `paid`.** Design this carefully and document accounting/legal implications.

For the SAME MasterOrder, different VendorOrders may use different approved ways to pay for goods:

**A. Rider advances cash / pays merchant directly at pickup** (existing default): rider records payout to each branch, merchant confirms amount/proof, customer reimburses the rider at handover where policy permits, platform commission remains only on delivery fee. Capture `advancedByRider`, amount due, merchant receipt, reimbursement and dispute separately. Limit total cash exposure and check eligibility before dispatch.

**B. Customer pays merchant (e.g., pharmacy) DIRECTLY** after contacting the pharmacy through scoped in-app chat or an authorized external channel: merchant can provide legitimate payment instructions/merchant-owned payment link; customer pays merchant, **not** rider/platform. Proof screenshot/reference/chat does NOT automatically verify funds. Use direct merchant provider-confirmation/webhook, verified reconciliation or authorized merchant confirmation with appropriate auditing/receipt rules. If and only if verified, do NOT ask rider to pay the already-funded merchant again and do NOT collect product principal again from customer. Handle payment shortfall, overpayment, cancellation and merchant refunds without misrepresenting platform custody. Delivery fee still needs a separate payer/collection method. Limit personal payment data and require merchant identity validation.

**C. Customer pays the PLATFORM** through an approved PSP/payment method: platform accounts for customer funds and owes merchant/rider payouts (or uses a legally supported marketplace/split-settlement mechanism). Before enabling this live, check contract/KYC, Egyptian regulatory requirements, escrow/marketplace capability, merchant onboarding, refunds, webhook signatures, chargebacks and payout eligibility. Build adapter + sandbox and ledger now; real collection, custody, split pay and disbursement remain DISABLED until approved. If customer pays platform digitally and rider paid merchant, there must be a **verified funded way to reimburse rider**; never pretend COD replenished the rider.

**D. Platform funds/reimburses rider or directly settles merchant** where legally and operationally approved: separate funding instruction, approval, receipt/reference, payout execution, reconciliation, reversal and dispute; never automatically disburse based solely on an unauthenticated frontend state or unverified screenshot.

**E. Mixed flows within one order**, including customer-direct merchant for Vendor A, rider-advanced Vendor B, and platform-collected/settled Vendor C, with a separate delivery fee settlement. A master order should not be completed financially while any vendor principals, platform obligations or rider reimbursements are unresolved.

Implement:
1. An explicit per-VendorOrder `PaymentArrangement` / funding and settlement intent model (funds owner, payee, collection rail, payer, expected amount, current status, verified evidence, order version, currency) and append-only immutable `FinancialLedgerEntry` / balanced journal equivalents. Distinguish merchandise principal, delivery fee, commission, rider advance, merchant settlement, rider reimbursement, platform liability, customer refund, chargeback, adjustment, and disputed exposure.
2. A clear, audited state machine: `PROPOSED -> AWAITING_PAYMENT -> CLAIMED -> VERIFICATION_PENDING -> VERIFIED -> SETTLED`, plus `FAILED/REJECTED/CANCELLED/DISPUTED/REFUND_PENDING/REFUNDED` as appropriate; adapt names to schema. Never turn a mere claim, manual image or chat into automatically verified bank funds. Reversals/compensating entries only, no destructive edits of ledger history.
3. Immutable merchant price snapshots, fee/quote version, idempotent transaction IDs, webhook signature verification, replay protection, race-safe refunds, reconciliation matching, partial settlements and owner-scoped records. Money in integer piasters. Validate that goods are not double-funded/collected; refuse contradictory payment directions.
4. Upfront payment choice and user-facing breakdown BEFORE checkout, including exactly **who receives money** for each merchant, who pays delivery fee, how refunds work, and payment status of every suborder. Customer must explicitly confirm any changes to charges or payee after checkout.
5. Admin finance panels with separate payable/receivable balances per merchant/rider/platform, exceptions and approvals. Merchant-facing direct-payment proof/confirmation; rider-facing advances/reimbursements; customer-facing per-vendor statuses and support.
6. Cash on delivery default; InstaPay/Vodafone Cash can be supported via configured manual/sandbox verification flows, but screenshots alone never verify payment. If a suitable Egyptian PSP supports legally compliant marketplace flows, implement through vetted adapter and sandbox first; **do not invent wallet/bank APIs, credentials, automated split settlement or guaranteed payouts**.
7. Explicit return and refund handling per VendorOrder, including customer direct-to-merchant returns, rider out-of-pocket advances, platform-paid goods, payment reversal/chargeback and unreturnable goods. Preserve full-order cancellation requests at any time, but never promise automatic actual refunds.
8. Fail-closed live-money feature flags and a launch checklist requiring product-owner sign-off of refunds, platform fees (if any), cash responsibility, merchant contracts, data protection and legal compliance. **Do NOT autonomously enable or operate real transfers or collect real funds**.

Make one comprehensive **payment scenario matrix** in docs, with at least: rider advance + COD; direct pharmacy payment; platform-funded merchant; platform payout to rider; mixed multi-vendor; partial pickup then full cancellation; merchant refused refund; duplicate webhook; disputed proof; extra delivery fee; attempted double collection; payout failure. Cover them with automated tests.

## 6. COMPLETE THE BACKEND OPERATIONAL WORKFLOWS (CURRENT PHASES 4–8)

Respect `docs/MVP_PHASES.md` but update the roadmap to include payment-path evolution, maps/chat and visual deliverables. Work through:

- **Phase 4 — merchant payments, COD and payment arrangements:** merchant-confirmed rider cash advances, customer collections, platform receivables/payables, verified payment receipts, sandbox PSP adapter, idempotent ledger, separate payment arrangements. Ensure real transfers remain disabled.
- **Phase 5 — whole-order cancellations/returns:** always allow initiating cancellation; stop future pickups safely; model paid versus unpaid vendor items, custody chain, returns accepted/rejected, actual verified refunds and disputes; split multi-customer route unaffected orders from cancelled order safely where operationally possible. Business rules for who pays failed-trip fees and return costs require owner approval; do not silently invent charges.
- **Phase 6 — rider admin/settlements:** full rider account record, vehicle verification, active toggle, override max orders, availability, completed/ongoing trips, cash exposure, commissions only on delivered-fee earnings, Cairo business-period weekly/monthly statements, remittances, adjustment history, audit and balance reconciliation.
- **Phase 7 — customer/rider/merchant/admin UI and chats/maps:** ship working Android-focused Flutter customer and rider apps, responsive merchant and admin web, connected to authorized real API and sandbox fixtures, Arabic UI and visual reviews.
- **Phase 8 — pilot hardening:** observability, error handling, backup/restore tests, migration rollback docs, rate limiting, security/a11y/privacy reviews, verification plans, per-region service zones, real map-provider coverage testing, PSP readiness, disaster recovery, cost monitoring, product/medicine compliance, pilot runbook, launch blockers.

Additional operational requirements:
- Real state updates for merchant preparation, rider arrived/picked up, cash paid with verified merchant evidence, rider delivered, customer receipt and final reconciliation. Guard impossible transitions; audit actor, cause, old/new version and timestamp. Operational GPS cannot substitute for delivery/payment proof.
- Independent vendor confirmation/stock acknowledgment and substitution consent. Avoid reserving/deducting stock indefinitely without expiry policy; add tested reservation/compensation handling and production-safe checkout gates.
- Merchant scope by branch; region-specific admin role, SUPPORT/FINANCE least privilege, auditable super-admin actions; auth hardening, verified phone/recovery and privileged MFA before launch.
- Customer/rider/merchant notifications for accepted/rejected/cancelled offers, readiness, delays, chat messages, refund disputes, with deduplication and privacy-safe payloads.
- Carrier stability: app background/foreground, session expiry, reconnects, eventual consistency, retry/dedup and resilient outbox processing. Do not use endless busy loops or unsafe polling.

## 7. NINE GITHUB PROJECTS TO REVIEW AND USE APPROPRIATELY

These nine real upstream repositories were selected and checked as active/not archived at task preparation. **Visit each, inspect current README, release/compatibility status, dependency constraints and license, then adopt it where beneficial**. DO NOT blindly vendor/copy whole applications or huge source trees, and do not pull unlicensed images/branding/assets. Prefer maintained official packages and pin tested versions. Keep attributions/license notices as needed.

1. **Mobile maps:** https://github.com/fleaflet/flutter_map — Flutter interactive map and markers.
2. **Admin maps:** https://github.com/maplibre/maplibre-gl-js — web vector map, layers and route geometry rendering.
3. **Road routing:** https://github.com/graphhopper/graphhopper — routing engine and architectural reference; keep provider API adapter separate from visual map and don't assume a local instance is free to operate.
4. **Flutter visual design:** https://github.com/gskinnerTeam/flutter-wonderous-app — composition, tasteful transitions, typography and rendering inspirations; don't clone UI or its assets.
5. **Admin/merchant UI:** https://github.com/shadcn-ui/ui — accessible web dashboard components.
6. **Web animation:** https://github.com/motiondivision/motion — small purposeful transitions, respect reduced motion.
7. **Realtime chat/updates:** https://github.com/socketio/socket.io — auth-scoped messaging and location events; evaluate Flutter-compatible client.
8. **Flutter platform/navigation packages:** https://github.com/flutter/packages — official Flutter packages as appropriate (navigation, platform integration and architecture).
9. **Flutter animations:** https://github.com/rive-app/rive-flutter — optional highly polished interaction components; use only if performance, licensing and maintenance fit.

Write `docs/UPSTREAM_REVIEW.md` with 9 rows: repo, exact package/release evaluated, license, chosen usage, reason, integration changes/tests, whether installed or **only inspiration**, and any rejection rationale. If an upstream choice is incompatible/outdated, replace with better-maintained alternative and explain; do not force a bad dependency just to satisfy the list.

## 8. EXTERNAL SERVICES, ACCOUNTS, APIS AND CREDENTIAL REQUESTS

Create `docs/EXTERNAL_SERVICES_SETUP.md` listing each service, precise account/console URL, required product/feature, environment variables, permission scopes, key restrictions, expected costs/free-tier considerations, privacy/ToS constraints and readiness state.

Candidate services (validate latest docs before integration; do NOT assume features/pricing):
- GraphHopper: https://www.graphhopper.com/ — Matrix + Routing APIs; verify Egypt and vehicle profiles; server-side `GRAPHHOPPER_API_KEY`, `GRAPHHOPPER_VERIFIED_PROFILES`, route provider flags.
- MapTiler: https://cloud.maptiler.com/ — map tiles/styles in Flutter/web; restrict frontend key by app/bundle/origin where supported and respect attribution/terms; or choose a more suitable licensed tiles provider and document why.
- Paymob: https://developers.paymob.com/ — investigate *sandbox* payment acceptance, webhooks, payout/disbursement and marketplace capabilities/eligibility in Egypt; use an adapter and document unsupported cases. Do not claim Paymob automatically supports split settlement or InstaPay/Vodafone Cash direct API unless verified.
- Firebase: https://console.firebase.google.com/ — FCM push notifications, optional Crashlytics; no real production credentials needed to design the notification interface.
- Any hosting, object storage, S3-compatible private storage, email/SMS OTP, monitoring, app-signing and store-deployment providers must be scoped and compared. Favor lowest practical cost for a one-markaz pilot.

**Do not ask the user to paste private keys, bank credentials, PSP secrets, HMAC secrets, Firebase service-account JSON or production certificates into chat, prompts, issues or PRs.** Put environment variable names/placeholders in `.env.example` and instructions for injecting real values through the Codex/CI environment or secure deployment secrets. If a real service cannot be called without credentials, build tested sandbox/mock adapters, report the exact missing account configuration and continue with independent tasks. No automatic purchase, subscription upgrade or account creation.

## 9. ARCHITECTURE, SECURITY AND DATA QUALITY

- Modular NestJS services with validated DTOs, scoped controllers, Prisma migrations, Postgres transactions; idempotent mutations; optimistic versions, row locks and uniqueness where concurrency matters; append-only financial/audit records. Redis/queue/outbox where justified; preserve deployability for a small pilot.
- Add contracts and OpenAPI docs for customer, rider, merchant and admin clients. Mobile client must not recreate sensitive business logic. Use typed API models and consistent monetary/error envelopes.
- Secure identity, RBAC, rate limiting and object ownership for all routes, message rooms and money state transitions. Do not expose merchants' sibling orders, unrelated customers' destinations or real-time location to unapproved parties.
- Protect precise GPS, prescription/medical documents, private chats and payment evidence using access policies, encryption/storage controls, expiring URLs, retention/deletion policies and privacy-safe logs. Clearly document any retention-related blocker.
- Sandbox/demo fixtures must be clearly labeled and never connect to production PSP or push actual money. Keep test/dev/prod environments and database URLs isolated.
- Never weaken existing Phase 1/2/3 safety boundaries just to make a happy-path UI demo pass. Never remove tests or suppress errors to achieve green CI.
- Verify local laws and appropriate professional review before real pharmacy/regulated commerce, consumer payments, returns and delivery operations in Egypt.

## 10. EXECUTION ORDER AND DEFINITION OF DONE

**Start by running a read-only baseline audit** of current main, actual repo structure, code/tests/CI, legacy TODOs and DB schema. Record `docs/MASTER_EXECUTION_PLAN.md` containing: inventory, gap analysis, business assumptions, dependency graph, individual PR-sized milestones, acceptance criteria, security gates and current completion state.

Recommended vertical slices, respecting dependencies:

**Slice A — visual/demo foundation and maps (first usable demonstration):** customer Flutter brand/design system and polished homepage from the 2 screenshots; rider Flutter app skeleton with map/route/offers; admin Next.js live dispatch map shell; licensed map layers, synthetic route demonstrations and clear mocked-vs-live states; proper docs for running emulator, admin browser and backend. No real financial transfers.

**Slice B — customer/merchant/rider order journeys + chat:** typed API integration, full multi-vendor browse/cart/order UI, identity/session, merchant preparation and rider offer flows, per-order rider/customer chat and per-merchant contact, notifications and order tracking, simulations and tests. Respect disabled real checkout.

**Slice C — explicit payment arrangements and Phase 4 ledger:** implement safe per-vendor funding methods, payment status, admin reconciliation, riders' cash advances/confirmations and webhook sandbox/contract testing. Keep bank transfers and real customer money disabled until reviewed.

**Slice D — Phase 5 cancellations, returns and disputes:** including multi-vendor mixed funding and multi-master route freezing/recovery.

**Slice E — Phase 6 admin/rider settlements/reports:** per-rider limits and earnings, fees, remittances and audited adjustment workflows.

**Slice F — final app workflows, security and pilot hardening:** finish missing UX, realistic maps provider validation, production readiness checklist and end-to-end acceptance tests. Prepare Android debug/release build instructions; production distribution stays owner-controlled.

You may revise slice boundaries with reasons, but always deliver reviewable working increments. Build vertical slices that use real APIs where safe, rather than presenting static prototypes as integrated. Update `PLANS.md` and `docs/MVP_PHASES.md` to reflect implemented vs future capabilities and link evidence.

For EVERY slice:
1. State exact scope, assumptions and blockers in documentation.
2. Implement production-quality code within that scope, schema migrations with forward/backward/rollback notes, complete authorization and model isolation, demo fixtures only where marked.
3. Run available `pnpm install --frozen-lockfile`, schema validation/migration on separated databases, `pnpm build`, `pnpm lint`, `pnpm test`, repository checks, Flutter `flutter analyze` and `flutter test`, plus e2e/device/browser tests when available. Adapt commands only to actual repo scripts; document skipped tests accurately.
4. Add positive, negative, race-condition, privacy and payment scenario tests. Address failures and regressions; don't ignore flaky failures.
5. Manually evaluate screenshots and animations at practical mobile sizes (small Android and mid-range Android) and admin desktop; use visual captures if emulator/browser tooling exists.
6. Audit dependency versions/licenses, secrets, API key scopes, performance, accessibility and PII leakage. Add operational logging without sensitive payloads.
7. Commit cleanly, create PR against main, include changed-files summary, exact commands/results, migration notes, UI captures where available, risks, env variables, unresolved blockers and next slice.
8. **Do not merge your own PR**; request owner review before proceeding where integration requires the PR to be merged. Do not falsely assert subsequent slices are completed while waiting.

## 11. NON-NEGOTIABLE ACCEPTANCE SCENARIOS

Create realistic automatic/integration/e2e tests wherever possible for:

- A customer places one master order with 1, 4 and 30 vendors (data model and guarded sandbox flows), while merchants see only their own suborder.
- Rider 1 has two customer orders, maxOrders=3, then accepts a third only if route, payment exposure, weight/volume, time, readiness and cargo constraints pass; reducing max to 1 preserves current assignments but blocks new offers.
- Hybrid: single offer timeout -> small group -> admin assistance -> rider explicitly accepts. Two riders accepting concurrently yield exactly ONE assignment.
- Rider mobile map and admin map reflect the same authoritative route/markers and changes; demo movement is unmistakably simulated; real position without consent is not collected/disclosed.
- Rider/customer chat works only for an assigned master order. Merchant chat only for their branch and proper order; no sibling order access; unread/offline/reconnect behavior works.
- A customer contacts a pharmacy, merchant provides valid direct payment instructions, payment is claimed but not verified, then verified by an appropriate party: rider must not pay that pharmacy again. A second vendor in the SAME master order may still require a rider advance.
- Platform receives a SANDBOX verified payment, finance ledger shows platform liability, and a sandbox merchant/rider payout is booked and reconciled; failure/duplicate webhook causes no double credit or double payout.
- A customer cancels the whole master order after one merchant has been paid, another not yet collected, and a third paid directly by the customer: each liability, return/refund and dispute remains distinct; unrelated co-batched customer orders are protected.
- Online/offline, missing provider credentials, routing timeout/unreachable roads, denied consent, stale map location, expired quote, repeated checkout, concurrent stock mutation, provider webhook replays, cross-region admin access denial.
- Live checkout and live financial transfers remain OFF until all regulated/provider/operational gates are explicitly reviewed and passed.

## 12. HOW TO REPORT BACK — REQUIRED FINAL RESPONSE

At each PR/session end, provide a concise report in **Egyptian Arabic**, containing:
- Current branch, base SHA, PR URL, commits, what was actually implemented versus mock/planned.
- Features visible now in customer/rider/merchant/admin apps, with exact run commands and screenshots/capture paths if generated.
- Test counts, exact commands run, green/red CI and any unrun checks.
- A brief table of financial and location-safety gates and their on/off status.
- The complete list of external accounts/API keys the OWNER must acquire **later**, specifying public key versus server secret and how to configure securely; do not request the literal secret in chat.
- Any unresolved owner policy decisions (financial responsibility, split payouts, customer refunds, return fees, pharmacy law, etc.), with safest default **disabled**.
- Next PR-sized task and how to resume execution without repeating completed work.

**BEGIN NOW:** Verify latest main and merged Phase 3, inspect the repository and both UI reference screenshots, create the master execution plan, then implement Slice A with real working maps/demo and high-quality customer home UI, repair failures, run tests and open the first PR. Continue toward all remaining slices through reviewable PRs without violating safety gates or misrepresenting readiness.