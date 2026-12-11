# Execution status

This is the one authoritative progress record. Newest first. Each entry names the branch, commit and the exact checks that ran.

The status words are the ones in FEATURE_MATRIX.md:
- "locally verified" is never "CI verified";
- nothing is production ready or deployed.

## 2026-12-11 — Parcel photos (branch `claude/parcel-photos`)

**What:** the optional parcel photos that waited for picture storage (PARCELS.md, "Photos"). The Rider may photograph the parcel at pickup, at the handover and on return. The sender may add photos of a problem within the 72-hour report window. They are private (PostgreSQL only, append-only), with three per step. The portal shows them on each parcel card.

**Checks** (`scripts/local-ci.sh --skip-install --strict api portal flutter repo`, head `1db1837`; local evidence, not GitHub CI): all 21 steps PASS.
- API 899/899, plus domain 13 and unit 19;
- portal 182/182;
- Flutter: tayarak_api 301, customer 154, Rider 58.

The first run failed one test: `db-roles` keeps its own list of append-only tables, and `ParcelPhoto` was added to it.

**New tests:**
- API `parcels.test.mjs`: one photo test, covering upload, three per step, replay, who may see, the problem photos, the audit and the database checks;
- package: 4 widget tests and the contract;
- portal: 1 test.

**Not run:** no device or camera. Picking from the camera or gallery (`image_picker`) is untested on a phone; the tests use a stand-in.

## 2026-12-11 — Order anything (اطلب أي حاجة), five pull requests

**Asked by the owner:** plan and finish the whole "order anything" feature (backend, apps, portal, tests, design), then execute it to the end.

**Built:**
1. API (`claude/anything-api`): four tables with database rules, two cash-ledger kinds, the request lifecycle, customer, Rider and staff endpoints, push, settings `ANYTHING_*` (owner decision D19, off).
2. Customer app (`claude/anything-customer`): three-step request, request screen with progress, limit raise, receipt photo, cancel/support and receipt answer; open requests in «طلباتي».
3. Rider app (`claude/anything-rider`): nearby board, accept, lines not found, limit raise, camera receipt (image_picker 1.2.4), purchase, collect and deliver, give back or report forbidden goods.
4. Portal (`claude/anything-portal`): `/anything` desk with detail, receipt photo, history, assign and cancel; ledger labels and an `anythingOrderId` export column.
5. Documents (`claude/anything-docs`).

**Pull requests (all merged):** #166 API, #174 customer app, #175 Rider app, #181 portal; this one is the documents.

**Checks** (`scripts/local-ci.sh --skip-install --strict api portal flutter repo`; local evidence, not GitHub CI):
- #166, head `6872e26`: 858/864 API tests in the full run.
  - The 6 failures were connections refused by the shared PostgreSQL.
  - The three files rerun alone on the same commit: 31/31.
  - The run before the rides merge (`dfa99bd`): 839/839, every step PASS.
- #174, head `91c6655`, every step PASS:
  - API 866/866;
  - portal 156/156;
  - Flutter: tayarak_api 275, customer 115, Rider 39.
- #175, head `f734ac0`: 859/867 in the full run.
  - The failures were connections refused in `funded-checkout` and `quality`. Rerun alone on the same commit: 166/166.
  - An earlier run collapsed when disk D: filled up and PostgreSQL crashed (06:39). It is not counted.
- #181, head `6b20a31`: 864/867 in the full run, portal 168/168.
  - Two failures were connections refused.
  - One was a time-dependent assertion already on main (`support.test.mjs:74`: its regex `/31\.0/` matches a timestamp such as `05:41:31.013Z`).
  - Rerun alone: 176/176.
- New tests:
  - `test/anything-orders.test.mjs`: 8;
  - customer `anything_test.dart`: 6;
  - Rider `anything_test.dart`: 7;
  - portal `anything.test.mjs`: 6;
  - 3 new screens in the accessibility tour.
- Screenshots: `D:/tayarak-toolchain/qa/anything`.

**Owner decision:** D19. Parcels took D17 and rides took D18 while this work was in progress.

**Found while testing:** a LinkTile with no action is drawn disabled (2.68:1 contrast), found by the tour's pixel check and replaced in both apps. Several Claude sessions were running full API suites on the shared PostgreSQL at the same time (parcels, chat, rides); a CI run that is interfered with must be repeated, never read as a pass or a fail.

**Not verified:** a real phone camera, a real shop, real roads, push through Google.

## 2026-12-11 — Parcel delivery, portal (branch `claude/parcel-4-portal`)

Added:

- the «الطرود» page (PARCELS.md, "Portal"), with figures, filters, unlocking a code and cancelling before pickup;
- parcels marked as parcels in «الطلبات».

**Checks:**

- `test/parcels.test.mjs` (5): it checks parsing, filters, money (commission only where accrued) and which actions are allowed;
- the portal typecheck passed;
- all 155 portal tests passed.

**Fixed in review, same branch:**

- Insights: "average order value" counts shop orders only, and delivered parcels and their fees count (METRICS.md).
- A code tried out of order is refused uncounted.
- The send screen starts on a size the region can carry.

`parcels` and `metrics` API suites (19 tests) and the package `parcel_test` (14) passed.

The full local CI ran before the merge.

## 2026-12-11 — Parcel delivery, Rider app (branch `claude/parcel-3-rider`)

The Rider's side of parcels (PARCELS.md, "Rider app"):

- a parcel offer card;
- the parcel stop button opens the parcels screen;
- the parcels screen, with pickup and fee, delivery by code and fee, failed delivery, and return with the sender's code.

Route stops say `parcel: true`.

**Checks:**

- package `rider_parcel_test.dart`: 6 tests;
- rider `parcel_trip_test.dart`: 2 tests;
- the Rider screen in the tour, in Arabic and English;
- the l10n audits;
- all three Flutter packages: 265, 39 and 97 tests passed;
- the parcel API test checks the stop flag.

The full local CI ran before the merge.

## 2026-12-11 — Parcel delivery, customer app (branch `claude/parcel-2-customer`)

The sender's side of parcels (PARCELS.md, "Customer app"):

- the home tile opens the parcel hub where parcels are open, and keeps the old "not available yet" sheet elsewhere;
- sending in three steps;
- one parcel's page with the handover code;
- parcels in "my orders" and in notifications.

The API adds `kind` to the orders list. While building this, two defects were found and fixed:

- the cancel dialog's text field was disposed during the closing animation;
- the timeline's future steps were below the contrast floor.

**Checks:**

- package `parcel_test.dart`: 13 tests;
- customer `parcels_test.dart`: 4 tests;
- the tour's six new screens, in Arabic and English;
- the l10n audits;
- the parcel API test, extended.

The full local CI ran before the merge.

## 2026-12-10 — Parcel delivery, backend (branch `claude/parcel-1-api`)

The owner approved a full parcel-delivery plan (customer, Rider, portal, tests) on 10 December 2026. This slice is the API and the database.

- A parcel is an `Order` of kind `PARCEL` with a `ParcelDetail` row.
- Migration `20261210001000_parcels` is additive. Every existing order and quote becomes `STORE`.
- PostgreSQL rules: no shop orders, goods total 0, details fixed, steps in order, kind fixed.
- Dispatch, route labels and tracking know a parcel's pickup and its return to the sender.
- Store-order endpoints ignore parcels.
- The referral sweep only settles on store orders, so a parcel cannot use up a referral.
- `PARCEL_REGIONS` is off by default. Startup refuses a parcel region that does not take real orders.
- Owner decision D17 added. See [PARCELS.md](PARCELS.md).
- D17 decided on 2026-12-11: the sending rules follow Uber, DiDi and inDrive. The rules cover prohibited items, EGP 5,000, 20 kg (10 kg on two wheels), the return fee, a Rider's refusal at pickup, and 72-hour reports; goods are not insured. `PARCEL_REGIONS` is still empty.

**Checks:**

- `test/parcels.test.mjs` (new, 10 tests) passed against PostgreSQL. It covers:
  - closed by default and the startup checks;
  - price validation, and a refused synthetic road;
  - each payer's ledger rows;
  - return to the sender;
  - cancellation before and after pickup;
  - code lock and unlock;
  - isolation from other customers, Riders and regions;
  - the database rules;
  - region pause.
- The full local CI ran before the merge (counts in the PR).

## 2026-12-10 and 11 — Order chat: Rider ↔ shop, my chats, staff inbox (#162, with #163 and #164 stacked into it)

**Asked by the owner:** a complete plan for chat between customer and Rider and between Rider and shops, with access to every chat from the main dashboard, a professional design, and full testing. Pictures and voice notes are on hold. The plan was approved on 10 December 2026 ("نفذ").

**How it landed:** three stacked PRs.
- Each slice first passed a strict local CI on its own commit:
  - #162 API at be6d3ef: 821/821 + 19/19;
  - #163 apps at 3442b6b: Flutter 245 / 93 / 37;
  - #164 portal at ca092c1: 156/156.
- Then #164 merged into #163, #163 into #162, and `main` was merged in three times (parcels #165–#169, rides #170/#172, order-anything #166/#174 and #173). Every conflict was an append-only list (the API test list, two translation tables); both sides were kept.
- #162 merged as 860b92f, after `bash scripts/local-ci.sh --skip-install --strict api portal flutter repo` (db-roles probe on) passed on its exact head 2ae1a08:

| Group | Result on 2ae1a08 |
|---|---|
| API | 867/867 integration + 19/19 domain |
| Portal | 162/162 |
| Scripts | 13/13 |
| Flutter (shared / customer / Rider) | 282 / 115 / 39, analyze and format clean |
| Repo checks | pass |

The pictures and docs for this work are in production/CHAT.md and `docs/captures/chat/`.

**End-to-end run (11 December 2026, synthetic lab, its own `tayarak_chate2e_test` database, `CHAT_STAFF_INBOX_ENABLED=true`):**
- **API:** a script covered six messages across the three conversations, isolation (customer, Rider, finance), each party's list and unread counts, read receipts, the staff inbox, code search, hold, a support message while held, release, and notices without text. 26/26 passed.
- **Android emulator** (AVD Medium_Phone, debug builds of ca092c1 against the lab):
  - The Rider opened "My chats" (three conversations with unread badges) and the shop conversation.
  - The Rider saw the read tick and the support message, and sent a quick reply.
  - A shop reply sent from the API appeared within 5 seconds without a tap.
  - The customer typed and sent a message, then reported the Rider's message from the sheet. The report reached the support inbox ("reported" filter) and the report queue.
- **Portal in headless Edge:**
  - The shop opened an order's chats (customer and Rider tabs, unread counts) on desktop and phone width.
  - Support opened the inbox, the Rider ↔ shop conversation with both parties, the hold and the support message.
  - No horizontal overflow, unnamed buttons or unlabelled fields.

**Found and fixed on the way:**
- **API:** the "My chats" list crashed on a conversation without messages (caught by a new widget test).
- **Apps:**
  - The read tick was gold on red at 2.97:1 (the tour's contrast check caught it).
  - The report link under every message rendered without the Cairo font. Reporting is now a tap on the message.
- **Portal:**
  - Staff saw Rider and shop messages as red bubbles with near-invisible text.
  - The order-lines list rule laid shop chat bubbles out as rows.
  - The quick replies showed a scrollbar.
- **Before this:** shops had chat only on sandbox orders; they now have it on every order.

**Environment note:** another session ran four test suites on the shared cluster at the same time. One full API run failed at the TUKTUK delivery-scenario setup ("stage=owned-context, code=UNEXPECTED"), and 139 finance tests that depend on it then failed. On its own the scenario passed 5/5, so did the rerun on the same commit. Later runs failed the same way while up to four sessions ran suites at once ("Too many database connections ... remaining connection slots are reserved", max_connections 60). The sessions agreed through cross-session messages to pause their suites and merges, and the final run was green.

**Not done (needs the owner):**
- Turning chat on for real orders (`LIVE_CHAT_ENABLED`) and the staff inbox (`CHAT_STAFF_INBOX_ENABLED`) on staging. This waits for the chat retention decision (D7) and counsel's wording for "support may review chats" (D8).
- Pictures and voice notes (on hold).
- Push to a closed app (D9, PUSH.md).
- A new tester APK.

## 2026-12-10 — Full emulator and browser test, scenario videos, icons and splash (branch `claude/e2e-qa`)

**Asked by the owner:** test every application on the emulator and in the browser, fix every bug found without coming back, record two complete scenario videos per app (ordering and map tracking for the customer; the trip and the real moving map for the Rider), add the launcher icon and a professional animated splash, then push everything.

**How it was tested:**
- Portal: a crawl in headless Edge opened every sidebar page for super admin, admin, finance, support and merchant, and recorded console errors, exceptions, failed calls (status ≥ 400) and alerts.
- Apps: profile builds on the Android emulator (AVD Medium_Phone, API 34) against the synthetic lab (`node scripts/demo.mjs --skip-build --free-rider --vendors=1`, map origin Nasr City, Protomaps through the API, OSRM public server for the drawn line only). Whole cycle: sign-in, shop, cart, address, vehicle, price, cash-on-delivery checkout, shop acceptance and preparation (portal), Rider offer and acceptance, payment to the shop, shop and finance confirmation (portal), handover, pickup, tracking on the real map, delivery, receipt, the Rider's share.
- The synthetic Rider was moved along real streets by a local script sending positions to the lab (no device GPS).

**Found and fixed:** B-11 to B-17 in [../qa/BUG_REPORT.md](../qa/BUG_REPORT.md), plus four Rider-app defects found while recording: the 15-second refresh swallowed a tap on "accept"; the trip map could stay without streets after an offer was accepted; "all stops" crashed on a single point; at the customer's door the main button was the shop-collection one.

**Added:** launcher icons and the animated start-up screen (BRAND.md explains the working mark); `--free-rider` for the demo lab; the demo map settings documented in SERVICES_AND_ENV.md.

**Videos (local files, not in Git):** `D:/tayarak-toolchain/qa/video/final/` holds `tayarak-customer-1-order.mp4` (2:59), `tayarak-customer-2-tracking.mp4` (3:04), `tayarak-rider-1-trip.mp4` (3:57) and `tayarak-rider-2-live-map.mp4` (2:42). Synthetic data only; times and prices are the lab's, the road line is OSRM's.

## 2026-12-08 and 09 — The gap plan, phases 0–6 (#153, #154, #155 and the next pull request)

**Before this:** the owner approved the full gap plan on 8 December 2026 and asked for every phase engineering can do alone, without check-ins. `main` was cd60ee7 (then 74d1f5b with #152, merged earlier).

**Merged, each after a full strict local CI on its exact commit** (`bash scripts/local-ci.sh --skip-install --strict api portal flutter repo`, db-roles probe on):

| PR | What | API | Flutter (shared / customer / Rider) |
|---|---|---|---|
| #153 | Phase 0: compose passes every setting; strict CI; safe dependency updates; eight project skills; security status table; SEC-02 | 791/791 | 217 / 91 / 32 |
| #154 | Phase 1: real-order notices, chat (`LIVE_CHAT_ENABLED`), returns after delivery (`LIVE_RETURN_WINDOW_HOURS`), shop statement, finance report, accountant export, overdue commission (`LIVE_COD_COMMISSION_DUE_DAYS`), push server side (`PUSH_PROVIDER`) | 802/802 | 221 / 91 / 32 |
| #155 | Phases 2–4, 6 (part): sessions admin, audit origin, password rules, retention lock; product sections, CSV import/export, low stock; search filters and suggestions; release builds without demo notes; health page; region pause | 813/813 | 223 / 92 / 32 |

**Found and fixed on the way** (docs/qa/BUG_REPORT.md): 18 settings compose did not pass; real orders wrote no notices; a generated migration that dropped `Product.searchName` (never pushed); conflict markers that hid a test file. The repo check now refuses each of these.

**Not done:** everything that needs the owner, counsel, the accountant, a server, phones or GitHub billing (CURRENT_STATE.md, "What is left").

## 2026-12-08 — UI review, fifth slice: the portal (V4 phase 8), branch `claude/v4-portal-captures`

**Before this:** #151 was merged after its full local CI; `main` = cd60ee7.

**Added:** `scripts/capture-portal.mjs`. It drives headless Edge over the DevTools protocol, with no new package, against the synthetic lab (3013) and the built portal (3010).
- **Coverage:** 4 roles and 26 pages, plus sign-in. Pictures were taken at desktop size, and at phone size for 5 pages.
- **Page checks, all clean:**
  - no horizontal scroll;
  - no buttons, links or fields without a name;
  - no images without `alt`;
  - `rtl`;
  - one `h1`.

**Fixed, UI-09:** the portal mixed digit systems, and so did the API's labels. It now uses `ar-EG-u-nu-latn` everywhere: Arabic words with Western digits, as in the apps.

**Note:** another demo, from an earlier session, was running on 3000–3100 and was left alone. This slice used its own ports.

**Checks that ran:**
- Portal: 144/144.
- Full local CI: see the PR.

## 2026-12-08 — UI review, fourth slice (V4 phase 8), branch `claude/v4-ui-review-4`

**Before this:** #150 was merged after its full local CI; `main` = 0de67ba.

**Added:**
- Shop reviews, notifications and Rider settlements are now in `packages/tayarak_api/test/tour_test.dart`. Each is checked in Arabic and English.
- 6 more pictures, which makes 26 screens in all.

**Fixed, UI-08:** on the shop reviews screen, the read-only stars beside each comment overflowed by 19 px at wide text, because each star had a 48 × 48 tap box. Shown stars are now small; stars that can be tapped stay 48 × 48.

**Checked, not a problem:** the "اتقرا" chip and the disabled "افتح" button, at full size.

**Checks that ran:**
- tayarak_api: 217/217.
- Full local CI: see the PR.

## 2026-12-08 — UI review, third slice: times from the server (V4 phase 8, UI-07), branch `claude/v4-ui-dates`

**Before this:** #149 was merged after its full local CI; `main` = aad4c1b.

**Found:** the problem is wider than recorded in #149.
- `custodyCairo()` and three inline formatters in the API write every `…AtCairo` label with `ar-EG`. That covers returns, settlements, custody, delivery history, receipts, chat and funding claims.
- The apps showed those labels as they came. They were Arabic with Arabic-Indic digits, also in English.

**Fix, in the apps only:**
- `serverMoment(raw, label)` writes the instant that comes with each label (`occurredAt`, `createdAt`, …) with the app's own `cairoMoment()`.
- It keeps the server's label only when there is no readable instant. That changes 15 call sites.
- The API is unchanged, so the Arabic-only portal, which shows the same labels, is unchanged too.

**Checks that ran:**
- Flutter format and analyze: clean.
- Tests: tayarak_api 211/211, customer 91/91, rider 32/32.
- Repo checks: PASS.
- Full local CI: see the PR.

## 2026-12-08 — UI review, second slice (V4 phase 8), branch `claude/v4-ui-review-2`

**Before this:** #148 (first slice) was merged after its full local CI; `main` = e2a772e.

**Added:** `packages/tayarak_api/test/tour_test.dart`. It covers 8 shared screens: favorites, referral, credits, customer live orders, tracking, Rider live orders, Rider performance and Rider returns. Each is checked in Arabic and English with the same checks as slice 1. 16 more pictures are in `docs/captures/ui-review/`.

**Fixed:**
- **UI-05:** Arabic-Indic digits are no longer mixed with Western ones; the apps use Western digits throughout.
- **UI-06:** an untranslated "ناقص", and a backwards arrow in English, in the decided substitutions of the customer's live order.

**Open:** UI-07. The API formats the sandbox `…AtCairo` dates in Arabic.

**Checks that ran:**
- Flutter format, analyze: clean.
- Tests: tayarak_api 210/210, customer 91/91, rider 32/32.
- Full local CI: see the PR.

## 2026-12-08 — UI review, first slice (V4 phase 8), branch `claude/v4-ui-review`

**Before this:** #147 (Android build) was merged after its full local CI; `main` = bf4f496.

**Added: a screen tour.**
- **Files:**
  - `apps/customer/test/tour_test.dart` covers 12 screens;
  - `apps/rider/test/tour_test.dart` covers 3 tabs;
  - the helpers are in `test/tour.dart`.
- **Checks on each screen, in Arabic and in English:**
  - direction;
  - layout errors;
  - tap targets;
  - text contrast, from the colour values against WCAG AA thresholds.
- **Pictures:** with `CAPTURE_DIR`, the tour writes one picture per screen with the real fonts. 30 of them are in `docs/captures/ui-review/`.
- **Inventory:** [UI_SCREEN_INVENTORY.md](../UI_SCREEN_INVENTORY.md).

**Fixed:**
- **UI-01:** `egp()` lost the minus sign of a negative amount under one pound, and had no thousands separator.
- **UI-02:** a long price was split across two lines on the customer product card.
- **UI-03:** the rider offer showed shop names joined into one sentence, which read in a confusing order in English. It now shows one shop per line.
- **UI-04:** the customer tracking timeline had the same problem. It now uses the new `joinNames()`/`isolate()` from `l10n.dart`.

**Found, not changed:** the launcher icon of both apps is still Flutter's default. No logo source file exists. This is an owner action: supply the approved logo.

**Checks that ran:**
- Flutter format and analyze: no issues.
- Tests: tayarak_api 193/193, customer 91/91, rider 32/32.
- Full local CI: see the PR.

**Not done:**
- **Shared-package screens:** not in the tour yet.
- **Portal:** no screenshots.
- **Devices:** no phone, and no TalkBack run.

**Correction:** the emulator does work. `emulator -accel-check` reports WHPX installed and usable; AVD `Medium_Phone` exists. The note "virtualisation is off" in earlier entries and in ENVIRONMENT_REPORT.md was wrong, and is corrected there. ENV-01 is now only "no Docker".

## 2026-12-07 — First Android build: a script defect fixed in both apps, branch `claude/v4-android-build`

**Before this:** #146 (cross-feature test) was merged after its full local CI; `main` = 78e9bd1.

**Found:** the Android build had never actually run, because GitHub CI does not run and no local build had been made. The first local build failed in both apps: `android/app/build.gradle.kts` used `java.util.Properties()` inline in the signing block. In a Gradle Kotlin script, `java` there resolves to the project's `java` extension, so the script did not compile. The defect came in with F6b.

**Fix:** `import java.util.Properties` in both files.

**Checks that ran (JDK 17, Android SDK 36):**
- `flutter build apk --debug`: PASS for both apps.
- `flutter build appbundle --release --dart-define=API_BASE_URL=https://api.example.invalid/api/`, as `.github/workflows/mobile.yml` does: PASS for both apps, unsigned, 55.7 MB and 55.3 MB.
- A release build without `API_BASE_URL` is refused by the release guard, as intended.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 790/790;
  - portal: 144/144;
  - Flutter: 192, 66 and 26.

**Not done:** no emulator or phone run. The emulator needs virtualisation, which is off (ENV-01).

## 2026-12-07 — Cross-feature test: scheduled order, substitution, cancellation (V4 phase 2), branch `claude/v4-cross-feature`

**Before this:** #145 (checkpoint) was merged after its full local CI; `main` = 9d92005.

**What changed:** new `apps/api/test/cross-feature.test.mjs`. It runs one real cash-on-delivery order through three features at once, with synthetic data:
1. **Scheduled order.** A slot is chosen, stock is held for it, and the order is set to "remove what is missing".
2. **Substitution.** The shop removes two of the three units. The removal applies at once, and a replay of the same request changes nothing.
3. **Cancellation.** The customer cancels before any pickup. A replay is answered, and a new request on the finished order is refused.

At every step the test checks that:
- stock comes back exactly once;
- the shop and order totals agree;
- the customer's amount to pay is the new goods total plus the unchanged fee;
- the slot is freed;
- no money row is written.

**Result:** it passed on the first run. These three features already work together correctly, and this test now guards that.

**Checks that ran:**
- `test/cross-feature.test.mjs` 1/1.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 790/790;
  - portal: 144/144;
  - Flutter: 192, 66 and 26;
  - repo checks.

## 2026-12-07 — Resume checkpoint and V4 index records (V4 sections 7, 19, 22), branch `claude/v4-checkpoint`

**Before this:** #144 (live ETA) was merged after its full local CI; `main` = 65074ad.

**What changed:**
- `docs/CURRENT_STATE.md` is now the resume checkpoint. It covers:
  - the PRs merged in this period;
  - the last passing checks;
  - a verified / unavailable / owner-decision table;
  - pending decisions;
  - the next three tasks;
  - the exact commands to resume.
- Short index pages, which point to the canonical records instead of copying them: `PROJECT_CONTEXT`, `PROJECT_AUDIT`, `FEATURE_MATRIX`, `SECURITY_AUDIT`, `UI_UX_AUDIT` (which says plainly that phase 8 is not done), `SKILLS_REGISTRY`, `IMPLEMENTATION_ROADMAP`, `TESTING_STRATEGY` and `PRODUCTION_READINESS`.
- `docs/qa/PROGRESS.json`: the same state in machine-readable form.

**Checks that ran:** full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
- API: 789/789;
- portal: 144/144;
- Flutter: 192, 66 and 26;
- repo checks.

## 2026-12-07 — Live arrival time for the customer (V4 ETA-01), branch `claude/v4-live-eta`

**Before this:** #143 (settings registry) was merged after its full local CI; `main` = bb1168f.

**Found:** the customer's arrival time came only from the route plan made at assignment. It did not follow the Rider's real movement.

**What changed:**
- **Live estimate:** while the Rider's position is fresh, `GET /api/orders/:id/tracking` asks the road provider (OSRM in production) for the remaining legs, from the Rider through the stops ahead to this customer's door. It waits at a pickup until the shop's ready time. This is `etaState: LIVE`, `basis: LIVE_ROUTE`.
- **Request limits:** one answer per route version and per ~100 m of movement, kept for a minute, and a budget of 6 road requests a minute per route.
- **Fallback:** without a fresh position, or when the provider fails or refuses the vehicle, the answer falls back to the planned time (`PLANNED`) or `UNKNOWN`. Nothing is guessed, and the price never changes.
- **App:** shows which estimate it is ("محسوب من مكان المندوب دلوقتي" or "تقدير من خطة المشوار"), in Arabic and English.
- **Docs:** TRACKING.md.

**Checks that ran:**
- API `test/order-tracking.test.mjs` 6/6. The new test covers the exact sum of legs, one road request reused by a second poll, the fallback on provider failure, and no road request with a stale position.
- Flutter `tracking_test.dart` (live estimate parsing) and the l10n check.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 789/789, plus 8/8 and 19/19 domain tests;
  - portal: 144/144;
  - Flutter: 192, 66 and 26, with format and analyze;
  - migrations and repo checks.

## 2026-12-07 — Settings registry (V4 section 15), branch `claude/v4-env-registry`

**Before this:** #142 (merchant sales report) was merged after its full local CI; `main` = cac47fc.

**What changed:**
- New `docs/SERVICES_AND_ENV.md`, built from the code. It lists 92 settings: API, API scripts, portal and app build defines. For each it gives where it is read, whether `.env.example` lists it, and what it does.
- `scripts/check_repo.py` now fails when the code reads a setting the registry does not name. It was checked both ways: removing one name made it fail, restoring it passed.
- `.env.example`:
  - added the two real settings it was missing, `OSRM_MATRIX_BLOCK` and `CLIENT_ERROR_RETENTION_DAYS`;
  - marked `REDIS_URL` and `PAYMENT_PROVIDER_SECRET`, which no code reads.

**Checks that ran:**
- `python scripts/check_repo.py` PASS.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 788/788;
  - portal: 144/144;
  - Flutter: 192, 66 and 26;
  - repo checks, including the new settings check.

## 2026-12-07 — Merchant sales report (V4 phase 5), branch `claude/v4-merchant-sales`

**Before this:** #141 (Rider GPS loss) was merged after its full local CI, under the owner's standing instruction; `main` = 0c1ff71.

**Found:**
- Merchants had a goods statement (money per branch), but no sales by product or day, and no download.
- There was no CSV export anywhere, so there was nothing to fix for formula injection; new exports must protect against it.

**What changed:**
- `GET /api/merchant/sales-report`: delivered goods by branch, day (Cairo) and product.
  - Only the merchant's own branches.
  - Real and test orders kept apart.
  - At most 500 products.
  - Limited to 30 reports a minute.
- Portal `/merchant/sales` ("مبيعات الفروع"), with a CSV download protected against formula injection. It is in the merchant navigation.
- New doc: `docs/production/MERCHANT_REPORTS.md`.
- Products have no category in the data model, so there is no category grouping.

**Checks that ran:**
- API `test/sales-report.test.mjs` 3/3.
- Portal `test/sales-report.test.mjs` 4/4.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 788/788, plus 8/8 and 19/19 domain tests;
  - portal: 144/144, including the Next.js build and lint of the new page;
  - Flutter: 192, 66 and 26;
  - migrations and repo checks.

## 2026-12-07 — Rider app: GPS lost while sharing (V4 phase 4), branch `claude/v4-rider-app`

**Before this:** the owner approved merging #140 and asked to continue without check-ins until everything is done, merging each slice after its full local CI. `main` = f62c405.

**Found:**
- If the GPS was switched off, or the position stream failed while the Rider was online, the error was swallowed (`onError: (_) {}`). The app still showed "متصل وبتستقبل عروض", while no position was sent and dispatch quietly stopped offering.
- The time of the last sent position was never shown.

**What changed:**
- `DevicePosition` stops and calls `onLost` when the GPS is switched off (service status stream) or the position stream fails or ends. The Rider screen then shows the existing "position not sent" notice with "ابعت موقعي".
- A warning appears when no position has reached the service for two minutes while sharing runs.
- Geolocator now sits behind `PositionSource`, so a stand-in can be used in tests. The app uses the real one only.
- TRACKING.md has a "Rider's side" section.

**Checks that ran:**
- New `apps/rider/test/device_position_test.dart` 6/6.
- Rider app 26/26 with analyze.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 785/785, plus 8/8 and 19/19 domain tests;
  - portal: 140/140;
  - Flutter: 192 (tayarak_api), 66 (customer), 26 (rider), with format and analyze;
  - build, lint, migrations and repo checks.

## 2026-12-07 — Routing: no silent car graph for motorcycles and tuk-tuks (V4 LOG-01, phase 4), branch `claude/v4-rider`

**Before this:** the owner approved merging #139; `main` = 918240e. This branch starts there.

**Found:** the production routing file (`deploy/routing/compose.routing.yml`) sent MOTORCYCLE and TUKTUK to the car graph. The API then labelled those routes `osrm-motorcycle` and `osrm-tuktuk`, so quotes and route snapshots named a profile that was never used. The V4 directive forbids this silent mapping until there is profile evidence and an approval.

**What changed:**
- `OSRM_ENDPOINTS` takes, per vehicle, either a URL (a graph built for that vehicle) or `{"url":…,"graph":<vehicle>}` (another vehicle's graph).
- The API refuses to start if one server is given two different graphs, so the old silent form can no longer be configured.
- New `OSRM_SHARED_GRAPH_APPROVED`, empty by default:
  - a vehicle on another vehicle's graph gets no price and no map line (503) until it is listed;
  - once listed, it is labelled with the graph it really used (`osrm-car-graph-for-motorcycle`).
- The compose file now says the motorcycle and tuk-tuk graph is the car's, and passes the approval through, empty unless the owner sets it.
- `verify-routes.mjs` reads the new form and reports which graph a trip was checked on.
- Docs: ROUTING.md and `.env.example`.
- Checked: nothing falls back to another vehicle or provider when a route is refused; the provider is chosen by setting only.

**Owner decision:** listing MOTORCYCLE or TUKTUK in `OSRM_SHARED_GRAPH_APPROVED` is part of D2, after the real-trip check. Until then real orders for those vehicles get no road price.

**Not verified:** the compose file was checked as YAML only. Docker is not on this machine (ENV-01), so no real OSRM server ran.

**Checks that ran:**
- `test/production-extras.test.mjs` 9/9 (2 new: settings, and refusal then approval against the stand-in server).
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 785/785, plus 8/8 and 19/19 domain tests;
  - portal: 140/140;
  - Flutter: 192, 66 and 20, with format and analyze;
  - build, lint, migrations and repo checks.

## 2026-12-07 — Customer app: open a favorite (V4 phase 3), branch `claude/v4-customer`

**Before this:** the owner approved merging #138; `main` = 3671bcf. This branch starts there.

**Found:** tapping a saved shop or product did nothing. The favorites screen had an `onOpen` hook, but the customer app never set it, and the API did not say which shop a saved product belongs to.

**What changed:**
- `GET /api/customer/favorites`: each item now has `shop`, in the shape of `GET /api/catalog/branches`.
  - It is the saved shop itself, or the shop of the saved product.
  - It is `null` for a hidden, pharmacy or switched-off shop, and for a hidden product.
- `FavoriteItem.shop` in the Dart client.
- The customer app opens that shop.
  - A saved product opens on its own sheet, if the shop still lists it.
  - An out-of-stock product still opens its shop.

**Checked, no change:** Arabic search already normalises letter forms (`tayarak_search_form`).

**Not done in this slice:** the push-notification abstraction. FCM is owner decision D9, and the apps poll in-app notices.

**Checks that ran:**
- API `test/favorites-reorder.test.mjs` 9/9 (1 new).
- Flutter: `favorites_test.dart` 6/6 (1 new); customer `recovery_flows_test.dart` (1 new); customer app 66/66.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API: 783/783, plus 8/8 and 19/19 domain tests;
  - portal: 140/140;
  - Flutter: 192 (tayarak_api), 66 (customer), 20 (rider), with format and analyze;
  - build, lint, migrations and repo checks.

## 2026-12-07 — Money review (V4 FIN-01, FIN-02), branch `claude/v4-finance`

**Before this:** the owner approved merging #137; `main` = fa2832e. This branch starts there.

**FIN-01 — what the customer can do at each stage:**
- **Found:**
  - On a real cash-on-delivery order the customer had no way to ask for cancellation after the Rider picked up goods. The API answered 409 "ask support", and the app only hid the button.
  - Before pickup, cancellation was already supported.
  - After delivery, the "problem" answer already sets the order to `DISPUTED` and opens a support request.
  - Sandbox orders already accept a cancellation request at every stage.
- **Fixed:**
  - After a pickup, `POST /api/live/orders/:id/cancel` from the customer opens one support request on the order (topic `DELIVERY`, with an audit row). It does not change the order status, cancel anything, refund anything or write a money row. Asking again returns the same request, and staff decide with the same endpoint.
  - The customer app shows "اطلب إلغاء من الدعم" after a pickup, and a notice that the order continues and no money moved.
  - LIVE_COD.md now has a stage-by-stage table.
- **Already covered, no change:**
  - Returned goods are restocked exactly once.
  - Refunds go only to the Rider, from the shop, with two-sided confirmation; the customer never receives one under cash on delivery.

**FIN-02 — weekly and monthly:**
- Sandbox settlements already supported both weekly and monthly cycles, with tested boundaries across the clock change.
- The real cash statement was weekly only.
  - It now also accepts `monthOf=YYYY-MM` (Cairo calendar month).
  - Both answers return `totals`; the weekly answer also keeps `week`.
  - The finance portal can choose a month; the Dart client has a `monthOf` option.
- Already covered, no change:
  - two-person commission confirmation and reversal (`live-cod.test.mjs`);
  - duplicate requests (idempotency keys);
  - Rider cash limits (`riderReservedCash`).
- Overdue commission is not built: its due date and rules are owner decision D4.

**Checks that ran:**
- The new tests failed first: the post-pickup request got 409.
- After the fixes:
  - `test/live-cod.test.mjs` 6/6;
  - Flutter `substitutions_test.dart` (new FIN-01 widget test) and `live_statement_test.dart` (new);
  - full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe): every step PASS except the API tests, which had 781/782. The failure was in `test/scheduled-orders.test.mjs` "measures the shop's answer time from the slot…", a pre-existing flaky test unrelated to this change:
    - on unchanged `main` it passed once; on this branch it passed and failed on successive runs with the same code;
    - cause: the test picked the first waiting scheduled shop order at branch 3, and earlier tests leave others there;
    - fix: the test now finds the shop order of its own order;
    - after the fix it passed 4 runs in a row, and the API step was run again alone: 782/782, plus 8/8 and 19/19 domain tests;
  - the rest of that full run: portal 140/140; Flutter 191 (tayarak_api, 2 new), 65 (customer), 20 (rider) with format and analyze; build, lint, migrations and repo checks.

## 2026-12-07 — Security recheck (V4 SEC-01), branch `claude/v4-security`

**Before this:** the owner approved merging #135 (maps) and #136 (tracking); `main` = 26737ec. This branch starts there.

**What changed:**
- **Fix:** substitution proposals are capped at 5 per line and 30 per shop order.
  - Before, a shop could re-propose on a line without end, because an expired proposal changes nothing and every proposal notifies the customer.
  - Also new: rate limits of 60 proposals a minute per shop user and 30 answers a minute per customer.
  - Documented in `SUBSTITUTIONS.md`.
- **New test:** `test/order-isolation.test.mjs`. It covers 23 order read paths against 4 kinds of outsider (an unrelated customer, a shop outside the order, an unassigned Rider, an admin of another region), plus their order lists.
- **Docs:** a "V4 SEC-01 check" section in `SECURITY_REVIEW.md` with each area, its result and evidence. Areas that held: isolation, after-commit referral settlement, account enumeration, repeated cancellations and returns, location disclosure, chat and support abuse.

**Checks that ran:**
- The new substitution test failed first (the 6th proposal got 201) and passed after the fix.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API 781/781 (777 before, plus 1 substitution test and 3 isolation tests), and 8/8 + 19/19 domain tests;
  - portal 140/140;
  - Flutter 189 (tayarak_api), 65 (customer), 20 (rider), with format and analyze;
  - build, lint, migrations and repo checks.

**Not done:** the other V4 phases. OSRM is still blocked (ENV-01). The substitution caps are engineering defaults the owner may change.

## 2026-12-07 — Customer follows the Rider (TRACK-01), branch `claude/v4-tracking` (stacked on PR #135)

**Before this:** the owner approved pushing `claude/v4-maps` and opening PR #135, and asked to keep going. This branch builds on it because the tracking map uses the same basemap.

**What changed:**
- API `apps/api/src/logistics/order-tracking.ts`: `GET /api/orders/:id/tracking`.
  - Only the order's own active customer can read it; others get 404, and staff, merchants and Riders get 403.
  - Rate limit: 30 requests a minute per customer.
  - States: `WAITING_FOR_RIDER`, `ON_THE_WAY`, `LOCATION_STALE`, `PAUSED`, `ENDED`.
  - The Rider's position is returned only while fresh and only during the carrying stages. It is rounded to about 11 m.
  - Only this order's own pickups and door are returned, plus a count of other stops before it. No route line, no Rider identity.
  - The planned arrival is labelled an estimate from the route plan.
- Apps: `packages/tayarak_api/lib/tracking_screen.dart`, opened from the order screen ("تابع المندوب") while the order is confirmed, picking up or out for delivery.
  - Polls every 15 s, and stops when the order ends, the session changes, the screen closes or the server refuses.
  - Map markers when the build has a basemap, and always a text timeline.
  - Arabic and English.
- Docs: new `docs/production/TRACKING.md`; new FEATURE_MATRIX row F4.5b.

**Checks that ran:**
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe).
  - API: 777/777 integration tests (772 before plus 5 new in `test/order-tracking.test.mjs`), plus 8/8 and 19/19 domain tests.
  - Portal: 140/140.
  - Flutter tayarak_api: 189 (181 plus 8 new in `test/tracking_test.dart`).
  - Flutter rider: 20.
  - Format and analyze, build, lint, migrations and repo checks.
- One failure in that run: the customer test `order detail must not revive private cached rows…` failed because the new tracking entry pushed the order total below its 600-pixel test screen.
  - Fix: the test now uses a taller screen.
  - After the fix, customer: 65/65 with format and analyze. The whole run was not repeated for this one test change.

**Not done:** no route line for the customer (needs OSRM, ENV-01); no live ETA recalculation (ETA-01); no phone or emulator check; all positions synthetic.

## 2026-12-07 — Protomaps basemap through the API (MAP-01), branch `claude/v4-maps`

**Before this:** the owner approved merging #134 (English in the apps) and #133 (this log's previous entry). Both were merged; `main` = 2806066. This branch starts there.

**What changed:**
- API `apps/api/src/maps/map-tiles.ts`: `/api/map/tiles`, `/api/map/glyphs`, `/api/map/sprites`. The Protomaps key (`PROTOMAPS_API_KEY`) stays on the server; zoom 0–15, Egypt only from zoom 6, per-address and daily limits, memory cache, shared in-flight requests, startup checks that never print the key.
- Portal: `basemap.mjs` builds the MapLibre style from `@protomaps/basemaps` 5.7.2 with Arabic labels when built with `NEXT_PUBLIC_MAP_PROVIDER=protomaps`; the raster server stays the fallback.
- Apps: the basemap moved to `packages/tayarak_api/lib/basemap.dart` (both apps re-export it). `--dart-define=MAP_PROVIDER=protomaps` draws vector tiles with `vector_map_tiles` 9.0.0-beta.13; labels follow the app language; latlong2 0.9.1 → 0.10.1 (required by vector_map_tiles).
- Docs: MAPS.md (how, limits, key exposure, terms, licences), `.env.example`, FEATURE_MATRIX, `docs/qa/ENVIRONMENT_REPORT.md`, and the V4 directive copied to `docs/CLAUDE_MASTER_PROMPT.md`.

**Checks that ran:**
- `test/map-tiles.test.mjs` 8/8 against a local stand-in for Protomaps (first run found simultaneous requests each going out; fixed).
- Portal `test/basemap.test.mjs` 5/5; Flutter `test/basemap_test.dart` 6/6 (the first run found two style expressions and a one-line attribution the Flutter renderer could not handle; fixed).
- Live, with the real key, synthetic points only: a real Cairo tile through the local API (second request from cache), and headless Edge screenshots of the portal style and of a Flutter web preview in Arabic and English (`.local/qa/maps/`, ignored).
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS: API 772/772 integration tests (764 before plus 8 new) and 8/8 + 19/19 domain tests; portal 140/140; Flutter 181 (tayarak_api), 65 (customer), 20 (rider) with format and analyze; build, lint, check-migrations, migrate, repo checks. The first full run had found a circular import (config.ts → map-tiles → identity → config) that broke loading in one test file; the settings checks moved to the Nest-free `map-config.ts`.

**Not done or blocked:** no phone or emulator check; OSRM graph build blocked (no Docker, ENV-01); commercial use of the hosted Protomaps API needs an owner decision; the rest of the V4 directive is not started.

## 2026-12-07 — PRs #122–#132 merged to `main` (1669bc2) with owner approval

**How it was merged:**
- First rehearsed locally: all eleven branches merged in order on one branch, then the full local CI run on that result.
- Each PR branch then got `main` merged in, with conflict resolutions taken from the tested rehearsal, and was merged with a merge commit.
- The tree of `main` at 1669bc2 is byte-identical to the tested rehearsal tree.

**Full local CI on that tree (`scripts/local-ci.sh --skip-install api portal flutter repo`), every step PASS:**
- API: 764/764 integration tests, plus 8/8 and 19/19 domain tests;
- portal: 135/135;
- Flutter: 157 (tayarak_api), 61 (customer), 16 (rider), with format and analyze;
- also passed: build, lint, `check-migrations`, migrate (dev and test), repo checks;
- `db-roles` ran for real, with a roles database.

**Defects the combined run found and fixed before merging:**
1. The scheduled-orders migration rewrote `protect_quoted_order()` from the pre-F10 version. That froze the goods total again, so every substitution answered 500. New forward migration `20261208005500_quoted_order_guard_merge` (in #131) keeps both rules. No applied migration was edited.
2. Favorites called `available()` without the branch hours it needs since F11, so the endpoint answered 500. Fixed in #125.
3. A portal label in #129 was saved in Windows-1256, and `next build` refused the file. It is now UTF-8.
4. A metrics test in #126 failed on Windows checkouts that use CRLF line endings.
5. A customer checkout test had to scroll to the consent box, because the coupon field and the missing-item choice together made the page longer.

**Still not done:**
- GitHub CI (billing);
- browser and device checks;
- English localization (F6.5);
- owner decisions D3 and D11–D15, which keep their features off.

## 2026-12-06 — Waves D1–D3 implemented as separate PRs (merged 2026-12-07, see above)

Every PR was pushed only after the orchestrator reviewed it and ran `db-roles` itself with a real roles database (`ROLES_ADMIN_DATABASE_URL`). Before this, that test had been skipping itself silently on local runs. The orchestrator also ran each PR's own tests and the Flutter suites it touched.

| PR | Branch (base) | Feature | Orchestrator's own run |
|---|---|---|---|
| #123 | f10-favorites-reorder (main) | Favorites and reorder | db-roles + favorites-reorder 10/10 |
| #124 | f10-reviews (main) | Reviews, reports, moderation, appeals (D11) | db-roles 2/2 |
| #125 | f11-branch-hours (main) | Weekly hours, closures | db-roles 2/2; customer 56/56, rider 16/16 |
| #126 | f13-admin-insights (main) | Period metrics, charts, audit explorer | db-roles + metrics + overview 14/14 |
| #127 | f10-promotions (main) | Coupons engine (D12 gate) | db-roles + promotions 15/15; rider 16/16 |
| #128 | f10-substitutions (main) | Missing items and substitutions | db-roles + substitutions 20/20 |
| #129 | f4-region-polygons (main) | Region boundaries (D3) | db-roles + region-boundary + live-cod 15/15; rider 16/16 |
| #130 | f12-rider-performance (#124) | Rider performance, informational | db-roles + rider-performance 9/9 |
| #131 | f10-scheduled-orders (#125) | Scheduled orders (D15) | db-roles + scheduled-orders 12/12; rider 16/16 |
| #132 | f10-referrals (#127) | Referrals and credits (D13) | 9 files, 83/83 |

**Review fix made before pushing #132:** referral settlement had run inside the delivery transaction, so a referral error would have rolled back a real delivery. It now runs after commit, with a leader-locked sweep, and a forced-failure test covers it.

**Not yet done:**
- the whole API suite on a branch that combines all of these;
- English localization (deferred until merges, because it touches every screen);
- browser and device checks;
- GitHub CI.

**Next:**
1. Merge in dependency order after owner approval: #122, #123, #124, #125, #126, #127, #128, #129, then #130, #131, #132.
2. Run the full local CI after each merge.

## 2026-12-06 — Master directive, stage A and wave D1 started

**State of `main` (3b78306):**
- Merged: F0–F9 (#91–#121).
- Last full local run on `main`: API 659/659 plus 8/8 domain tests, portal 90/90, Flutter 123 (tayarak_api) / 54 (customer) / 16 (rider), `check-migrations` OK, lint and `check_repo` OK.
- GitHub Actions has never run on these commits, because billing refuses jobs. Workflows are unchanged.
- Open PRs: Dependabot #106–#111 only.

**Stage A (`claude/stage-a-local-ci`):**
- `scripts/local-ci.sh` and `scripts/local-ci.ps1`. Both were run:
  - `.sh`: `repo` PASS, and `flutter` 12/12 steps PASS (format, analyze and test for the three Dart packages);
  - `.ps1`: `-Groups repo,api` in a worktree without `node_modules` reported FAIL for validate, build and lint, and SKIP for the database. That is correct: no dependencies were installed there.
- `.claude/agents/*.md`: seven role definitions with model and effort, as the directive asks.
- New docs: LOCAL_CI_GUIDE.md, FEATURE_MATRIX.md, MASTER_EXECUTION_PLAN.md, OWNER_DECISIONS.md (D11–D16 added), and this file.

**Wave D1, in progress on separate branches and worktrees:**
- favorites and reorder;
- weekly hours and closures;
- reviews and moderation.

**Not yet written:** the remaining directive documents (API_CONTRACTS, DATABASE_DESIGN, DESIGN_SYSTEM, the per-app specs, PERFORMANCE_REPORT, TESTING_MATRIX, BACKUP_RESTORE_RUNBOOK). Their nearest existing equivalents:
- `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/WORKFLOWS.md`;
- runbooks under `docs/production/runbooks`;
- DEPLOYMENT_PLAN.md and SECURITY_REVIEW.md.

**Next:** review and test each D1 branch, push, and open its PR. Then wave D2.
