# Pilot go/no-go checklist (roadmap F9)

Every line needs evidence (a link to a CI run, a log, a screenshot or a signed note) before a real customer orders.
The owner signs the decision. "Built" in the repository is not the same as "verified in production".

**Evidence updated 12 December 2026** at `main` 1d8dd51 (PRs up to #198). `#N` means `https://github.com/Imtoord/tayarak/pull/N`. Status words:

| Status | Meaning |
|---|---|
| **done** | Evidence exists for what the line asks |
| **partly** | Some of it has evidence; the rest is named |
| **owner** | Waits for the owner (or the accountant, where named) |
| **counsel** | Waits for counsel (D8) |
| **blocked: AWS free plan** | The AWS account's free plan refuses the action (an organization policy): instance size, S3 off-site backup bucket, SSM Run Command. The owner must upgrade the plan |
| **blocked: billing** | GitHub Actions does not start jobs until the owner fixes GitHub billing |

"Locally verified" means the full strict local CI (`scripts/local-ci.sh --strict`, 21 steps) passed on the exact merged commit, on a private PostgreSQL cluster. It is never "CI verified".

## Owner decisions

| # | Decision | Where it is used | Status | Evidence |
|---|---|---|---|---|
| D2 | Routing: self-hosted OSRM (built) or a hosted API | `ROUTES_PROVIDER`, ROUTING.md | **done** (decided 12 Dec) | OWNER_DECISIONS.md "Made", #188; OSRM for one area on staging, #159 |
| D3 | Launch region and boundary | `LIVE_COD_REGIONS`, the region in `/regions` | **owner** | Regions and polygons built (#129); staging test region Dairut (#161) is not a launch decision |
| D4 | Fees and commission per vehicle, order cash limit, open orders per customer, unpaid commission, lost goods | `/pricing`, `LIVE_COD_*`, LIVE_COD.md | **partly**: week from Saturday, commission due after 3 days, returns 48 h (shop refunds goods, fee kept unless Rider at fault) decided 12 Dec (#188). **owner + accountant**: fee and commission amounts, cash limit, open orders, lost goods | OWNER_DECISIONS.md; overdue commission built (#154) |
| D5 | SMS provider, or staff-made customer accounts | `EMAIL_PROVIDER`, `CUSTOMER_STAFF_ONBOARDING` | **done** (18 Dec): no SMS; every code goes by email | Email sign-up on staging since 14 Dec (#216, #220); phone-account codes by email (this change) |
| D6 | Android application IDs, upload key, Play account | ANDROID_RELEASE.md | **partly**: IDs `com.tayarak.customer`, `com.tayarak.rider` decided 9 Dec. **owner**: upload key, Play account | Unsigned release bundles built locally 7 Dec (ANDROID_RELEASE.md); tester-key APKs for the closed test (#161) |
| D7 | Retention periods, legal texts | `RETENTION_*`, PRIVACY.md | **partly**: periods decided 12 Dec (#188), receipt and parcel photo purge built (#190). **counsel**: legal texts; **owner**: parcel photo period | PRIVACY.md; drafts in [../release/legal/](../release/legal/README.md) |
| D8 | Data-protection licence, transfer permits, terms and privacy texts | `/privacy`, `/terms` | **counsel** | Drafts and the differences from today's pages: [../release/legal/README.md](../release/legal/README.md) |
| D9 | Push notifications now or later | `PUSH_PROVIDER`, PUSH.md | **done** (FCM, 9 Dec). Not yet sent through Google | #158 |
| D12 | Who funds a discount; how it is booked against goods, delivery fee and commission; stacking; partial refunds | `PROMOTIONS_ACCOUNTING_APPROVED`, PROMOTIONS.md | **done**: no discounts in the pilot (12 Dec); offers row hidden | #188, #197 |
| D13 | Referral reward value, qualifying order, expiry, reversal; anti-abuse limits | `REFERRAL_REWARDS_APPROVED`, `REFERRAL_ATTACH_DAYS`, `REFERRAL_BURST_PER_DAY`, REFERRALS.md | **done**: no referral rewards in the pilot (12 Dec) | #188 |
| D17 | Parcel rules and the region | `PARCEL_REGIONS`, PARCELS.md | **partly**: rules decided 11 Dec (#173). **owner**: region; **counsel**: liability wording | [../release/legal/PARCELS_RULES.md](../release/legal/PARCELS_RULES.md) |
| D18 | Personal rides: licence and insurance | `LIVE_RIDE_REGIONS` | **counsel + owner**; rides stay off | #170, #172, #183–#185; [../release/legal/RIDES_NOTE.md](../release/legal/RIDES_NOTE.md) |
| D19 | "Order anything" limits and rules | `ANYTHING_*` | **done** (12 Dec): 1,000 EGP, pin required, 90-day receipt photos. **counsel**: forbidden list; **accountant**: booking the platform's payback to a Rider (not built) | #166, #174, #175, #181, #182, #188–#191 |

## Must be true before the first real order

- [ ] GitHub Actions running; the latest `main` CI is green (tests, images, security, mobile, Android bundle).
  - **Status: blocked: billing (owner).** Every job of the `main` run on 1d8dd51 (run 48930310165) reports "The job was not started because recent account payments have failed or your spending limit needs to be increased". The same holds for #188–#198.
  - Evidence of the substitute: full strict local CI, 21 PASS, on each merged commit of #188–#198 (each PR's description; for example API 947/947, customer 171 and portal 210 on #197; API 936/936 on #195). Earlier runs: [../qa/LOCAL_CI_REPORT.md](../qa/LOCAL_CI_REPORT.md).
- [ ] Server rented; `deploy/compose.prod.yml` up with real domains and certificates; runbooks/deploy.md followed.
  - **Status: partly; owner (D1 production); blocked: AWS free plan (instance size).**
  - Evidence: staging on one EC2 t3.small in eu-north-1 since 9 December (61f9f05; then e42c103 on 11 December, [../CURRENT_STATE.md](../CURRENT_STATE.md)); Let's Encrypt certificates on `sslip.io` names; `GET https://api.13-62-116-18.sslip.io/api/health` answered `{"status":"ok"}` on 12 December. Disk grown to 40 GB and two CloudWatch recovery alarms added on 12 December.
  - Blocked: the t3.medium change the owner approved is refused (`ModifyInstanceAttribute`); the instance runs as t3.small. A deploy of #188–#198 to staging is not recorded in the repository.
  - Missing: a production server, a real domain.
- [ ] Off-site backup copy configured; restore drill run on the server, with the time recorded.
  - **Status: blocked: AWS free plan (S3 `CreateBucket` refused); restore drill on the server not recorded.**
  - Evidence: base backups and the restore drill exist in compose (runbooks/restore.md); the backup status page `/backups` and the `BackupRun` table (#192) show "off-site: no" until a bucket exists. SSM Run Command is also refused (AccessDenied) although the agent is online, so operations stay on SSH.
- [ ] OSRM graphs built; `verify-routes.mjs` passed on 20–50 measured trips in the launch region at the agreed tolerance.
  - **Status: partly; owner (measured trips).**
  - Evidence: OSRM graphs built on staging for the box 30.55,26.70,31.65,27.75 (Dairut, Assiut) (#159, ROUTING.md); real quotes answered in the closed test (#161, B-25 fixed). Not done: the measured-trip check, which needs real trips in the launch region (D3). A full Egypt graph needs more memory (blocked with the instance size).
- [ ] Tariffs and commission set in `/pricing` for the region's vehicles.
  - **Status: owner + accountant (D4 amounts).** `/pricing` and the tariff preview are built (#156).
- [ ] `LIVE_COD_*` set; staging run with one internal order end to end (cart → shop → dispatch → pay shop → handover → deliver → statement → commission payment recorded).
  - **Status: partly.**
  - Evidence: on 10 December a real cash order ran on staging in the Dairut test region with the signed release builds on the emulator: order → shop accepts and prepares → offer → Rider accepts → Rider pays the shop → shop confirms and hands over in the portal → customer follows the Rider → delivery and cash collection; defects B-27 to B-31 fixed (#161, [../qa/BUG_REPORT.md](../qa/BUG_REPORT.md)).
  - Not yet evidenced on staging: the statement and a Rider's commission payment (built and tested locally: `live-cod.test.mjs`, the Rider statement download #192).
- [ ] Cancellation rehearsed at each stage (before payment, after payment, after pickup), with the restock checked.
  - **Status: partly.** Locally verified: `live-cod.test.mjs` (FIN-01 stages, restock once) and `cross-feature.test.mjs` (EXECUTION_STATUS, 7 December). Not rehearsed on staging.
- [ ] Rider app on at least three real Android phones (old, new, low-memory): sign-in survives an app restart; position is shared only while online, with the notification; offers arrive.
  - **Status: owner (phones).** Only the emulator so far: full emulator run (#160) and the closed-test release builds (#161, B-29 and B-30 fixed). Testers received APKs; their results are not recorded.
- [ ] Customer app: address by GPS, real quote, order, cancel, confirm receipt.
  - **Status: partly.** On the emulator against staging (#161: B-27 fixed the GPS address map; real quote; order; delivery). Not on a real phone.
- [ ] Shops trained on confirming the Rider's payment and handing over; Riders trained on paying exact amounts.
  - **Status: owner.** Material: four scenario videos from the emulator and browser run (#160).
- [ ] Staff accounts (password alone since 31 December 2026, owner); `/finance/live` used once by the person who will run it.
  - **Status: partly; owner (people).** Built and locally verified: staff MFA (F5.4), commission payments and reversals (one staff member is enough since 25 December 2026, owner; money paid to a customer, a shop or a Rider is still never confirmed by whoever recorded it). Portal browser tests sign in and open finance (#195, 8/8 Playwright with axe).
- [ ] Privacy policy and terms reviewed and published; Play data-safety answers match PRIVACY.md.
  - **Status: counsel.** Drafts: [../release/legal/](../release/legal/README.md), [../release/DATA_SAFETY.md](../release/DATA_SAFETY.md), [../release/PLAY_LISTING.md](../release/PLAY_LISTING.md). The web deletion form now accepts 8-character customer passwords (this branch).
- [ ] Support: who answers, hours, and the escalation for disputes and lost goods.
  - **Status: owner.** The support desk, chat inbox and SLA view are built (#156, #162–#164); `SUPPORT_DESK_ENABLED` may be turned on (D7).
- [ ] Incident contacts and the rollback plan rehearsed (runbooks/rollback.md, disable-region.md).
  - **Status: owner.** Runbooks exist; per-region service switches without a restart (#193) and the region pause (#155) are built. No rehearsal recorded.
- [ ] Accountant reviewed LEDGER.md and the weekly statement.
  - **Status: owner (accountant).** Statement and export built (#154, #192).

## Other evidence since 9 December

| Area | Evidence | Status |
|---|---|---|
| Security review of everything merged since 36dc6b2 | #198: no critical findings; 2 medium and 4 low fixed ([SECURITY_REVIEW.md](SECURITY_REVIEW.md)) | done |
| Portal browser tests | #195: Playwright 8/8 on desktop and mobile, axe WCAG A/AA, three bugs fixed ([../qa/PORTAL_E2E.md](../qa/PORTAL_E2E.md)) | done (local) |
| Apps end to end | #160 full emulator run; #161 release builds on staging | done (emulator) |
| Retention purge of private photos | #190 | done (local); purge on the server needs the `RETENTION_*` values set |
| Instance size t3.medium, S3 off-site backup, SSM | Refused by the AWS free plan | blocked: AWS free plan |
| iOS | No Mac or Apple account | owner |

## Stop rules during the pilot

Turn the region off (remove it from `LIVE_COD_REGIONS` and restart the API: runbooks/disable-region.md) when any of these happens:
- a cash discrepancy that is not explained within a day;
- a Rider or shop safety incident;
- the API is unavailable for more than 15 minutes;
- a privacy incident.

## Owner sign-off

The owner signs here when every line above is done or knowingly accepted.

| Decision | Name | Date | Signature |
|---|---|---|---|
| Go / no-go for the first real order in region `[region]` | | | |
| Accepted open items (list) | | | |
