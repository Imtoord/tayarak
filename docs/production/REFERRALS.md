# Referrals and loyalty credits (F10.8, F13.12)

Status: **codes and attribution built; rewards closed until owner decision D13.** While `REFERRAL_REWARDS_APPROVED` is unset or `false`, a qualifying delivery records a `WOULD_QUALIFY` event (with the amount that would have been granted) and grants nothing. Staging and production refuse `true` until D13 is answered and the D12 discount ledger exists. Credits are promotions, so the D12 gate (`PROMOTIONS_ACCOUNTING_APPROVED`) still refuses them on real orders.

Code: `apps/api/src/referrals/` (`engine.ts`, `referrals.ts`, `gate.ts`). Migration: `20261208006000_referrals`. Tests: `apps/api/test/referrals.test.mjs`, `apps/admin/test/referrals.test.mjs`, `packages/tayarak_api/test/referral_test.dart`. Screens: portal `/referrals`; customer app «ادعي صحابك» and «رصيدي» (account tab).

## Codes and attribution

- `GET /api/customer/referral` makes the customer's code on the first call: ten characters from an alphabet without look-alikes (`A–Z` without `I L O`, digits `2–9`), random, unique, never changed (database trigger). It answers the code, how many people used it, how many were rewarded, the customer's own credits, and never anything about the referees.
- A new customer attaches someone's code once: at sign-up (`referralCode` on `POST /api/auth/sign-up`; a wrong code refuses the whole sign-up so the phone ticket can be used again) or with `POST /api/customer/referral/attach {code}`. Refused: unknown code (404), one's own code, a second code, after an order that was not cancelled, or more than `REFERRAL_ATTACH_DAYS` after sign-up (409). Ten tries a minute per customer (429). Spaces, dashes and lower case are accepted.
- One `Referral` row per referee (unique), with the attachment time and an append-only `ReferralEvent` history.

## Abuse checks (staff alerts; a flagged referral is never rewarded)

| Check | Rule |
|---|---|
| Self-referral | refused (409), and the database refuses `referrerId = refereeId` |
| Same phone | impossible: a phone holds one customer account (unique on the customer side; a Rider account may share it, but only customers refer and are referred) |
| Same place | a referee saved address within **50 m** (`REFERRAL_ADDRESS_RADIUS_METERS`, a fraud heuristic, not money) of a referrer saved address: `SHARED_ADDRESS`. Checked at attachment and again at the decision |
| Burst | a referrer gaining more than `REFERRAL_BURST_PER_DAY` referees in 24 hours: every referral past the limit is `BURST`. Attachments of one referrer are serialized, so parallel sign-ups cannot slip past |

Alerts are append-only (`ReferralAlert`). `GET /api/admin/referral-alerts?regionId=` shows region staff the alerts of referrals decided on an order of their region; a referral not decided yet has no region, so only `SUPER_ADMIN` sees it (no `regionId`). Only opaque ids are shown.

## Campaigns (staff)

| Action | Who | Endpoint |
|---|---|---|
| List with results | ADMIN or FINANCE of the region, SUPER_ADMIN | `GET /api/admin/referral-campaigns?regionId=` |
| Create a draft | ADMIN of the region, SUPER_ADMIN | `POST /api/admin/referral-campaigns` |
| Activate or resume | a **different** ADMIN/SUPER_ADMIN than the author | `POST /api/admin/referral-campaigns/:id/activate` |
| Pause, end | ADMIN of the region, SUPER_ADMIN | `POST …/:id/pause`, `…/:id/end` |

Terms (`startsAt`, `endsAt`, `referrerRewardPiasters`, `refereeRewardPiasters`, `minOrderGoodsPiasters`, `rewardMinGoodsPiasters`, `rewardValidDays`) are fixed when written (trigger); change them by ending the campaign and writing a new one. One `ACTIVE` campaign per region (partial unique index). Every write takes an `Idempotency-Key`, checks `expectedVersion`, and writes an `AuditLog` row and a `ReferralEvent`.

The list reports per campaign: referrals decided, rewarded, would-qualify (count and amount), not qualified, reversed; credits granted, used, revoked, and used-then-reversed (count and amount).

## Deciding and granting

The referee's **first delivered order** decides the referral, once (the referral row is locked; the outcome moves only `PENDING → REWARDED | WOULD_QUALIFY | NOT_QUALIFIED`, then possibly `→ REVERSED`):

1. the `ACTIVE` campaign of the order's region at that moment (none: `NOT_QUALIFIED / NO_CAMPAIGN`);
2. the goods of the shop parts actually `DELIVERED` against `minOrderGoodsPiasters` (`MIN_TOTAL`);
3. the abuse flags (`FLAGGED`);
4. D13 approved: `REWARDED`, two credits; otherwise `WOULD_QUALIFY`.

A credit is a **personal promotion**: `FIXED_GOODS`, `PLATFORM` funded, `perCustomerLimit = totalLimit = 1`, `ownerCustomerId` set, `minGoodsPiasters = rewardMinGoodsPiasters`, ending after `rewardValidDays`. Anyone but its owner gets `NOT_FOUND`; it is redeemed with the normal promotion code flow and its limits. The campaign's author and activator stand behind it, so the promotions' two-person rule holds. Rewards are unique per referral and role (`REFERRER`, `REFEREE`); a referrer whose account was closed gets nothing.

**Where it runs: after the commit, never inside it.** A referral can never block or undo a delivery, a cancellation or a return. Those transactions commit first; then `settleAfterCommit(orderId)` decides or reverses the referral in its own transaction: after the live COD delivery (`POST /api/live/rider/orders/:id/delivery`, also on a replay), the sandbox delivery completion, and every recovery-desk cancellation and return-case step. It never throws: a failure is logged as `referral.settle.failed` with only the error class and Prisma code. The leader-locked worker tick (`DispatchService.leaderTick`, `DISPATCH_WORKER_ENABLED`) then runs `sweepReferrals`: referrals still `PENDING` whose referee has a delivered order (the earliest decides), and decided referrals whose order was since cancelled or returned. Every settlement is idempotent under the referral row lock and the unique keys, so replays, concurrent deliveries, and the sweep running beside a request grant or reverse exactly once (tested, including a forced failure). A settlement delayed until the sweep uses the campaign active at that moment.

## Reversal

If the qualifying order is later cancelled, a live shop part is `RETURNED`, or a synthetic return case closes `CLOSED_RETURNED`, the referral becomes `REVERSED` once:

- an unused credit is ended (`REVOKED`); it can no longer be redeemed;
- a used credit is ended and recorded as `USED_REWARD_REVERSED` with its amount, for finance. Its order keeps the discount. **No cash is ever clawed back.**

## Owner decision D13 — settle with the accountant before `REFERRAL_REWARDS_APPROVED=true`

1. **Reward value.** Fixed amounts for referrer and referee, or a percentage? Same for every region? Who approves a campaign's amounts (today: any two region admins)?
2. **Qualifying order.** Only the first delivered order (today), or the first one above the minimum? Should sandbox-era orders, or orders paid in a particular way, count? Is a minimum of goods enough, or must the delivery fee also be paid in full?
3. **Attachment window.** How many days after sign-up (`REFERRAL_ATTACH_DAYS`)? Is "before the first order that was not cancelled" right?
4. **Expiry.** How long credits last (`rewardValidDays`, per campaign). Notify the customer before expiry?
5. **Reversal.** Today any cancellation or any returned part after delivery reverses the whole referral. Should a partial return keep the reward if the kept goods still meet the minimum? What should finance do with `USED_REWARD_REVERSED` (absorb it; never charge the customer)?
6. **Funding and booking.** Credits are `PLATFORM`-funded goods discounts. They need the D12 cash-ledger rules (what the Rider collects, what the shop receives) before real orders can use them. Is a referral credit a marketing expense per region? Tax treatment on receipts?
7. **Abuse limits.** The burst threshold (`REFERRAL_BURST_PER_DAY`), the 50 m radius, and what staff do with an alert (today: the referral is simply never rewarded; there is no manual override). Should a referrer have a lifetime cap on rewarded referrals?
8. **Stacking.** A credit is one promotion; today an order carries one promotion. May a credit combine with a campaign code?

## Settings

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `REFERRAL_REWARDS_APPROVED` | unset, `false`, `true` | none (off) | `true` grants credits on qualifying deliveries. Any other value stops the API. Staging and production refuse `true` for now. |
| `REFERRAL_ATTACH_DAYS` | 1–90 | none | Days after sign-up a code may be attached. Unset: attaching is refused (503). |
| `REFERRAL_BURST_PER_DAY` | 1–1000 | none | Referees per referrer per 24 h before referrals are flagged. Unset: attaching is refused (503). |

## Not built

- A post-delivery cancellation or return for **real** (live COD) orders does not exist in the product (live returns happen only before delivery; a delivered real order can only be confirmed or disputed). Reversal is therefore exercised on synthetic orders; the sweep would apply the same rule to a real order once such a path exists.

- A staff override to clear a flag or grant a reward by hand.
- Notifications (credit granted, about to expire).
- A share sheet: the app copies the code to the clipboard because no share plugin is in the project.
- Ledger postings for credits (D12/D13).
