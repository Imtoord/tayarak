# Current state (resume checkpoint)

Updated 24 December 2026; each section keeps its own date. This is the checkpoint section 7 of the V4 directive (`docs/CLAUDE_MASTER_PROMPT.md`) asks for. The running log, with each slice's exact checks, is [production/EXECUTION_STATUS.md](production/EXECUTION_STATUS.md); feature status words are in [production/FEATURE_MATRIX.md](production/FEATURE_MATRIX.md).

**Staging runs `main`** (24 December 2026) on one AWS EC2 t3.small in eu-north-1, with `deploy/compose.prod.yml` and `TAYARAK_ENVIRONMENT=staging`. 3624914 was released there that evening; the link `/opt/tayarak/current` on the server names the version that runs now. Portal `https://portal.13-62-116-18.sslip.io`, API `https://api.13-62-116-18.sslip.io` (sslip.io names until there is a domain; Let's Encrypt certificates). Secrets were generated on the server and live only in its `/opt/tayarak/shared/.env.prod`. Its orders are those of invited testers in the Dairut region. It is not a production launch.

No real payment or SMS has happened, and no order from the public. Push is built for Android (PUSH.md); it is not recorded yet that a notice reached a real phone through Google. GitHub's checks have run on every pull request since 13 December 2026.

## What a shop adds shows at once (1 January 2027)

Asked for by the owner. Products, names, sizes and add-ons, a products file, product pictures, and the shop's logo and cover show to customers the moment the shop saves them. No migration. Branch `claude/shop-shows-at-once`, on top of `claude/shop-kinds`.

- An administrator can hide a product or remove a picture afterwards, and no edit by the shop brings a hidden product back. Products that were waiting before this stay hidden until an administrator shows them.
- A pharmacy's products and pictures still wait for staff; customers do not see its products anyway.
- A new product without a weight and size counts as «خفيف» (1 kg, 1.5 litres), because an order without them finds no vehicle.
- Clause 3.2 of the draft shop agreement said that staff review first; it now says what happens.

## The page that asks for a ride (1 January 2027)

The owner's picture, built as it is: the map on the whole screen, «رايح فين؟», then «تحب تروح بإيه؟» with a price on every vehicle. The service has one new read, `POST /api/live/rides/plan`, so **the service goes first**: on an older one the page shows no road and no fares. No migration. Details: [PERSONAL_RIDE.md](production/PERSONAL_RIDE.md#customer-app).

## The page of a ride, and writing where to (1 January 2027)

- «مشوارك» after the pictures the owner approved: one map and one sheet from the search to the stars. One new read, `GET /api/live/rides/:id/line`, for the road ahead; on an older service the map shows the places without it. «إلغاء المشوار» is red, and the number and the date are gone.
- «على فين؟» is written, with the places of that name while the customer types, from open map data on our own server: [PLACES.md](production/PLACES.md). Two new routes, no migration. The server needs the file of places (`PLACES_FILE`); without it only the shops are found.

## The customer app on the iPhone (2 January 2027)

Not released. `apps/customer/ios` (bundle id `com.tayarak.customer`, iPhone only, iOS 15 or newer) builds unsigned. Push is ready on both sides with one migration, `20270102120000_iphone_push`, and needs an iOS app and an APNs key in Firebase: [PUSH.md](production/PUSH.md#iphone-customer-app). Google sign-in, «استخدم مكاني» and staying signed in are still Android only.

## Doctors and clinics, closed by default (31 December 2026)

Asked for by the owner. On a branch, not released: every part is built and tested, and nothing shows to customers until staff open a region. Three additive migrations: `20261231200000_clinics`, `20261231210000_clinic_service`, `20261231220000_clinic_patient_own_phone`. How it works, who sees what and how to open it: [CLINICS.md](production/CLINICS.md).

- **Staff** add a clinic and its doctor, open the region, see who really uses the queue, and answer complaints with the patient hidden until they say why.
- **The clinic** runs today's queue, the days ahead, patients, money (the doctor only), staff and prices in the portal.
- **The customer** finds a doctor, books for themselves or for one of their people, follows the turn live, moves or cancels it, and after the visit gets the follow-up, a pharmacy to ask and a way to complain.

## The cart page, redrawn (31 December 2026)

Asked for by the owner, who approved the pictures first. Three cards («طلبك», «التوصيل», «الحساب»), a sheet behind each decision, and one red button that says the next step. Only the app changed: prices, orders, idempotency and the API are as they were, and there is no migration. Rules and a picture: [design/v5](design/v5/README.md#the-cart-page-31-december-2026).

## Pharmacy invoices, closed by default (31 December 2026)

Asked for by the owner, who changed the earlier decision that medicine ends at the chat. One migration, `20261231100000_pharmacy_invoices`. Released to staging the same evening with #288 (`577fc0d`; the way back is `22ea0c8`), closed there: the server setting is not set and no area has the switch. Before anyone presses that switch read "Going back to an older version" in the document below.

- A customer photographs the prescription in the pharmacy chat, the pharmacy answers with a numbered, priced invoice, and the customer puts it in the normal cart from its card or by its number, with other shops in the same order: one order, one Rider, one delivery fee. Rules and data: [PHARMACY_INVOICES.md](production/PHARMACY_INVOICES.md).
- Only its customer opens an invoice, it is ordered once, and it has no time limit. The Rider, the other shops and the staff see a number and a total, never a medicine.
- It is off unless `PHARMACY_INVOICES_ENABLED=true` and the area's own switch are both on. It must not open to real people before a lawyer and a licensed pharmacist approve it, and before the Google Play listing says so ([OWNER_DECISIONS.md](production/OWNER_DECISIONS.md)).

## Staff sign in with the password alone (31 December 2026)

Asked for by the owner. Support, finance and both administrator roles type the phone number and the password, and no authenticator code, in every environment, also those who had set one up. `IDENTITY_STAFF_MFA_REQUIRED=true` brings the code back. A shop that turned it on for itself is still asked. No migration. Details: [ACCOUNTS.md](ACCOUNTS.md#two-step-sign-in).

## What can be done with a chat message (29 December 2026)

Asked for by the owner. Copy, share, call or copy the phone number in it, reply to it and react to it, in every conversation of the apps and in the shop's portal: [CHAT.md](production/CHAT.md#what-can-be-done-with-a-message). One additive migration, `20261229100000_chat_replies_reactions`. The service goes first: an app on an older service offers no reply and no reaction.

## The commission page and three demo shops (25 December 2026)

Asked for by the owner. One migration, `20261225210000_shop_commission`.

- «العمولة» in the portal holds every percentage: deliveries and rides for each vehicle, and each shop's own percentage of its goods, 0 % until staff change it. A shop's account, its payments and its waivers are on the same page, and the shop reads its account on «كشف البضاعة»: [SHOP_COMMISSION.md](production/SHOP_COMMISSION.md).
- On staging, in the pilot area, a super admin's switches opened shop pickup, pharmacy chat and shop chat before the order, and three demo shops were added: a pharmacy with no products, a bakery and a supermarket. Shop discounts, scheduled orders and referral rewards stay closed.
- Pharmacy orders stay off; the chat sells nothing. The owner decided the same day that it stays so: the pharmacy and the customer agree in the chat, the pharmacy phones the administration, and the administration sends a Rider outside the app.
- One staff member is enough for money since then (migration `20261226100000_one_person_money`): a payment or a waiver counts and is confirmed as it is recorded, and a wrong row is cancelled in one step ([OWNER_DECISIONS.md](production/OWNER_DECISIONS.md)).

## One list for the Rider, vehicles and the live line (25 December 2026)

Asked for by the owner. The pull request that carries this section holds all of it, with one migration, `20261225120000_live_signals`.

| What | Where it is described |
|---|---|
| The Rider's «الطلبات» is one list of all offers: shop orders, parcels, personal rides and «اطلب أي حاجة». The figures moved to «فلوسي», the notices to «حسابي»; the row with the name and the photo is gone | [PERSONAL_RIDE.md](production/PERSONAL_RIDE.md), [ANYTHING_ORDERS.md](production/ANYTHING_ORDERS.md) |
| Opening the Rider app is going online: it asks for the location first, and the switch is on «حسابي» | same |
| The customer chooses a motorcycle, a tuk-tuk or a car for a delivery, a parcel, a request or a ride, and only Riders with that vehicle are offered it. A region offers the vehicles that have a price and a limit | [API_CONTRACT.md](API_CONTRACT.md) |
| The apps hear of a change at once over one open line. An offer that a Rider took leaves the other phones without waiting for a read | [LIVE_SIGNALS.md](production/LIVE_SIGNALS.md) |
| The Rider's map follows the phone, fills the whole screen, turns to the direction of travel and keeps the screen on; the customer's map also fills the screen | [TRACKING.md](production/TRACKING.md) |

The portal still refreshes as before.

## Full test, design pass and maps (23 and 24 December 2026)

The owner asked for a complete test, for every screen of both apps and the portal to be improved, and for the forgotten password and both live maps to be fixed. The GitHub checks passed on every pull request before its merge.

| What | Pull requests |
|---|---|
| Test plan, 350 cases and the fixes of what they found: [qa/FULL_TEST_2026-12-23.md](qa/FULL_TEST_2026-12-23.md) | #253–#256 |
| A shop sets its place with one press on "my place now", inside its region, with no typed numbers. A product is a picture, a price and a category | #257 |
| Design of the customer app, the Rider app and the portal, also at 320 px, with text at 200% and in English | #258, #259, #261, #262 |
| Sign-in by phone or email. The mail after a new password names the account it is for, because one person may be a customer and a Rider. The customer's map stands still when the Rider does; the Rider's map follows the phone, and the streets come back after a weak network | #260 |
| A guest signs in from the delivery area | #263 |
| Streets are sharp from the first frame and keep their width between map tiles; foot buttons stay over the keyboard; distances under a kilometre are in metres | #264 |
| First steps of a new customer: the home says what to do first, the app goes back to where the sign-in was asked for, the only service area is chosen by itself, and the keyboard's own key goes on from step to step | #265 |
| CI keeps Gradle's downloads between runs, because Maven Central sometimes refuses them | #266 |
| Last review, the service: a lost answer keeps the person signed in, a busy server answers 429, signing out takes the phone's notifications away, pictures of a Rider's face go with the account, and an order is collected from the place it was priced with | #267 |
| Last review, the portal: hours typed with digits alone, answers beside the pressed button, typed products are kept, the place of a shop without the code of the map, and the shop's bar follows its hours | #268 |
| Last review, the apps: an order whose answer was lost is found again, two moving orders are both shown, a calmer map for the customer, and a map that goes with the Rider at one press | #269 |
| The order list says what is in each order and what it costs in all, and one order is read by its number however old it is | #270 |
| One page for an order: the map, the state, the Rider, every shop with its goods and prices, the bill and «إلغاء الطلب» at its end; each card of «طلباتي» names the shop, the goods and the price | #271 |
| Every service is back on the customer's home, in two rows of four; a closed one says so when it is pressed, an emptied cart keeps its area, the place of a ride is chosen as easily as an address, the home's bar says how the ride is going, and the Rider has the ride on the same full-screen map as an order | #272 |
| Reports of every conversation (orders, parcels, rides, order-anything requests, shops and pharmacies) are read and decided on one staff screen that opens on those that wait, and the bell counts all of them | #273 |
| Lengths of time, orders, shops and messages are said in the right Arabic words in both apps and the portal, and the Rider's home counts the day from the statement, so a ride counts like an order | #274 |
| Minor updates: NestJS 12.7, MapLibre 6.23 | #248 |
| Recording a backup takes moments, not five minutes and 600 MB of a small server's memory | #275 |
| What the review of the release found: the worker's share of the database connections, a ride beside a parcel or an earlier shop offer, and the steps of a release and of a rollback | #276 |

**Released to staging** on 24 December 2026 at 21:27 in Cairo ([runbooks/deploy.md](production/runbooks/deploy.md)), with four migrations: `20261223150000_recovery_code_account`, `20261223160000_device_session`, `20261224120000_session_pair_used` and `20261224130000_closed_rider_photos`. `MAP_PROVIDER=protomaps` was set before the build. `DB_POOL_SIZE` went from 5 to 10 right after it, because the worker's five rounds need more than five connections. Rides are open for the Dairut region in the settings, with 10 minutes of waiting at the pickup and 30 minutes of search.

Checked on the server: every service is healthy, the migrations and the database rights, the sign-in options, the street map inside the built portal, a backup and its record, and no failed round of the worker after the change of `DB_POOL_SIZE`. **Not checked there:** a staff sign-in to the portal, an order or a ride from start to end, a mail, and a push to a real phone.

**Still closed on staging.** Rides start when the fares are saved ([PERSONAL_RIDE.md](production/PERSONAL_RIDE.md)). Pharmacies start when an active pharmacy has a staff account and a super admin opens «محادثة الصيدليات» for the region ([PHARMACY_CHAT.md](production/PHARMACY_CHAT.md)); `LIVE_CHAT_ENABLED`, which they also need, is on there. Until then the home says they are not open in the area. The apps for the testers are customer 1.0.22 and Rider 1.0.19 or newer: sign-in by email and the fixed password recovery need the new server.

**Run on an Android 14 emulator against a local API:** an order from two shops from the cart to the cash, both live maps while the Rider moves and stands still, the first view after the Rider app is opened during a trip, a new address, the change of language, a ride from the request to the cash and one that was cancelled, and a conversation with a pharmacy with a photo and a report. **Not run:** a real phone and iOS.

**Waiting for the owner:** an email address for customers that staff add; keeping a review while closing its report; portrait only or not; the age of the newest database log on the backups page; the ride fares, and the licence and insurance before rides open to the public (D18).

## Production plan, 12 December 2026

On 12 December 2026 the owner approved a seven-phase production plan ("نفذ") and accepted engineering's recommended answers for D2, D4, D7, D10–D15, D19 and variants ([production/OWNER_DECISIONS.md](production/OWNER_DECISIONS.md), "Made"). Each pull request was merged after the full strict local CI on its exact commit; GitHub Actions still does not start (billing). `main` is now 1d8dd51.

| Phase | What | Pull requests | State |
|---|---|---|---|
| 1 | Record the decisions; customer passwords 8–128 characters (D10) | #188 | Merged |
| 2 | "Order anything": follow and rate the Rider (#189), receipt and parcel photos deleted after their keeping period (#190), customer ↔ Rider chat (#191) | #189–#191 | Merged |
| 3 | Shop sales reports, Rider statement download, backup status page (#192); per-region service switches and the order funnel (#193); portal English and dark mode (#194); sizes and add-ons (#196); home rows (#197) | #192–#194, #196, #197 | Merged |
| 4 | Portal Playwright tests (#195); security review follow-ups (#198). Emulator end-to-end, load test and the NestJS update are not merged yet | #195, #198 | Partly merged |
| 5 | Staging server: disk 40 GB and recovery alarms done. The t3.medium size, the S3 off-site backup bucket and SSM Run Command are refused by the AWS free plan (owner upgrades the plan) | — | Blocked |
| 6 | Open every service on the staging Dairut region and run every journey on the emulator | — | Not recorded yet |
| 7 | Release paperwork for 1.0.0, drafts for the owner and counsel: [release/PLAY_LISTING.md](release/PLAY_LISTING.md), [release/DATA_SAFETY.md](release/DATA_SAFETY.md), [release/legal/](release/legal/README.md), [release/RELEASE_NOTES_1.0.0.md](release/RELEASE_NOTES_1.0.0.md), evidence in [production/GO_NO_GO.md](production/GO_NO_GO.md) | branch `claude/p7docs` | Drafts |

Still open: D1 (production server), D3 (launch region), D4 amounts (accountant), D6 (upload key, Play account), D8 (counsel), D16, the D17 region, D18 (rides licence). No real customer order, payment, SMS or Play upload has happened.

## Order anything (اطلب أي حاجة), 11 December 2026

The home tile now opens a real "order anything" request where the owner opens it: write what you need, a fixed delivery fee, a spending limit; a Rider buys with own cash, photographs the receipt, delivers and collects receipt + fee in cash. API, database rules, cash ledger, customer and Rider screens, staff desk `/anything`. Off everywhere (`ANYTHING_ORDERS_REGIONS` empty) until owner decision D19. Rules: [production/ANYTHING_ORDERS.md](production/ANYTHING_ORDERS.md); pull requests #166 onwards, entry in EXECUTION_STATUS.

## Order chat (11 December 2026)

Merged in #162–#164 (docs in the next pull request):
- three conversations per order: customer ↔ Rider, customer ↔ shop and the new Rider ↔ shop;
- "My chats" with unread counts in both apps;
- a redesigned chat screen;
- shop chats on every order in the portal;
- a staff inbox at `/support/chats` (read, hold, write as support).

It is off until the flags are set (`LIVE_CHAT_ENABLED`, `CHAT_STAFF_INBOX_ENABLED`); both are on in staging. Pictures and voice are on hold. See [production/CHAT.md](production/CHAT.md).

## Full test and scenario videos (10 December 2026)

Every portal page was opened for every role in the browser and the whole order cycle was run on the Android emulator; 11 defects were fixed (BUG_REPORT B-11 to B-17 and four in the Rider app, listed in EXECUTION_STATUS). Both apps now have launcher icons and an animated start-up screen built from a working mark until the logo exists. Four scenario videos were recorded from the same runs (paths in EXECUTION_STATUS).

## Personal ride (11 December 2026)

The «مشوار شخصي» service is built end to end in five pull requests (API, database, customer app, Rider app, portal) and is **off everywhere** until owner and counsel decide D18; then `LIVE_RIDE_REGIONS` opens it region by region. Verified locally, not on GitHub CI, not on a device. See [production/PERSONAL_RIDE.md](production/PERSONAL_RIDE.md).

## The gap plan (owner approval, 8 December 2026)

The owner approved a plan of phases 0–11 and asked for every phase engineering can do alone, without check-ins. Owner, counsel, accountant and infrastructure items stay gated.

| Phase | What | Pull requests |
|---|---|---|
| 0 | Compose passes every setting; strict local CI; safe dependency updates; eight project skills; security status table; old money tables read-only | #153 |
| 1 | Real orders: notices, chat (gated), returns after delivery (gated), shop statement, finance report, accountant export, overdue commission (gated), push server side (gated) | #154 |
| 2 | Sessions admin, audit origin (network prefix and user agent), new-password rules, retention lock | #155 |
| 3 | Product sections and descriptions, CSV import with preview and export, low stock and best sellers | #155 |
| 4 | Search filters and suggestions; no demo notes in release builds | #155 |
| 6 | Service health page, region pause for new real orders | #155 |
| 6 (cont.) | Admin search, support SLA, join requests, tariff preview, live Rider map, QA reports, owner-decision recommendations | #156 |
| 8 (part) | Chat and return screens in the tour; two contrast and layout fixes | #156 |
| 6 (insights) | Returning customers (retention) | #156 |

## What is left, and who it needs

| Item | Needs |
|---|---|
| Real routing (OSRM build), self-hosted tiles, restore drill on the server | The staging server exists (compose and images ran there on 9 December); OSRM needs D2 and more memory than a t3.small |
| Push tried end to end through Google | A phone with the staging build, and a real-order test region (D3) on staging: only real-order notices are pushed (`docs/production/PUSH.md`) |
| Launcher icon and splash | Done with a working mark (10 December); the approved logo file replaces it (`scripts/app-icons.py`) |
| Android IDs, signing, Play listing, closed test | D6 and the owner's Play account |
| Turning on the returns window, commission due days, chat, support desk, reviews, scheduling, promotions, referrals | D4, D7, D11–D15 (settings exist, all off) |
| Privacy and terms texts, Rider and shop agreements, return policy | Counsel (D8) |
| Variants and add-ons | The menu rules (owner) |
| Breached-password service, proxy rate limit | Owner decision; a custom Caddy build on the server |
| Load test on the real server, TalkBack on phones, browser end-to-end | Server (D1), phones |
| GitHub CI green and branch protection | Billing (owner) |

Engineering items not done yet, which need no owner input: an order funnel (needs view and cart events that are not recorded today); document-verification screens (storing ID photos waits for D8); a Rider statement download; Playwright for the portal; integration tests on the emulator.

## Exact commands to resume

```bash
# Database (stopped after a reboot)
D:/tayarak-toolchain/pgsql/bin/pg_ctl.exe start -D D:/tayarak-toolchain/pgdata -l D:/tayarak-toolchain/pg.log -w -o "-p 55432"

# A new slice: worktree D:/Apps/tayarak-maps (CI) or D:/Apps/tayarak-nx (editing), from origin/main
git fetch origin && git switch -c claude/<slice> origin/main

# Pinned Flutter for every Flutter command
export PATH=/d/tayarak-toolchain/flutter/bin:$PATH FLUTTER_ROOT='D:\tayarak-toolchain\flutter' PUB_CACHE='D:\tayarak-toolchain\pub-cache' CI=true

# Full strict local CI (ROLES_ADMIN_DATABASE_URL from D:/tayarak-toolchain/secrets/pg_admin, URL-encoded; never printed)
PATH=/d/tayarak-toolchain/pgsql/bin:$PATH bash scripts/local-ci.sh --skip-install --strict api portal flutter repo
```

Run database test suites one at a time on the shared local cluster. A migration generated with `prisma migrate diff` must not keep the `DROP COLUMN "searchName"` line (the repo check refuses it).

## Where to look

| Need | Document |
|---|---|
| Feature status | [production/FEATURE_MATRIX.md](production/FEATURE_MATRIX.md) |
| Owner decisions and recommendations | [production/OWNER_DECISIONS.md](production/OWNER_DECISIONS.md) |
| Every setting | [SERVICES_AND_ENV.md](SERVICES_AND_ENV.md) |
| Real-order rules (notices, chat, returns, overdue commission, region pause) | [production/LIVE_COD.md](production/LIVE_COD.md) |
| Security state | [production/SECURITY_REVIEW.md](production/SECURITY_REVIEW.md), [qa/SECURITY_REPORT.md](qa/SECURITY_REPORT.md) |
| Tests by requirement, bugs, performance, last CI | [qa/](qa/) |
| Running log | [production/EXECUTION_STATUS.md](production/EXECUTION_STATUS.md) |

## History, not instructions

These stay as evidence: everything in `docs/archive/`, `PLANS.md`, `PROMPTS.md`, `MASTER_EXECUTION_PLAN.md`, `DELIVERY_LIFECYCLE_MILESTONE.md`, `DELIVERY_STACK_REVIEW.md` and the `PHASE*_RESULTS.md` files.
