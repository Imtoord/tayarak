# Legal drafts for Tayarak 1.0.0 (D8)

**DRAFT for counsel review (D8) — not published.** Nothing in this folder is legal advice or a published text. Engineering wrote these drafts on 12 December 2026 from the behaviour built on `main` (1d8dd51, PRs up to #198) and the owner's decisions in [../../production/OWNER_DECISIONS.md](../../production/OWNER_DECISIONS.md). Each file is Arabic first, then an English mirror. `[Brackets]` mark facts only the owner or counsel can give; **⚖** marks points counsel must confirm.

| File | What | Published where, once approved |
|---|---|---|
| [PRIVACY_POLICY.md](PRIVACY_POLICY.md) | Privacy policy (both apps and the portal) | Portal `/privacy` (Play's privacy policy URL) |
| [CUSTOMER_TERMS.md](CUSTOMER_TERMS.md) | Customer terms of use | Portal `/terms` |
| [RIDER_AGREEMENT.md](RIDER_AGREEMENT.md) | Rider (independent contractor) agreement | Signed at onboarding; not in the portal yet |
| [SHOP_AGREEMENT.md](SHOP_AGREEMENT.md) | Shop (merchant) agreement | Signed at onboarding; not in the portal yet |
| [RETURNS_AND_REFUNDS.md](RETURNS_AND_REFUNDS.md) | Cancellation, returns and refunds | Linked from `/terms` |
| [ORDER_ANYTHING_RULES.md](ORDER_ANYTHING_RULES.md) | "Order anything" rules (D19) | Linked from `/terms`; the app's rules sheet |
| [PARCELS_RULES.md](PARCELS_RULES.md) | Parcel sending rules (D17, `parcelPolicy` 2026-12-11) | Linked from `/terms`; the app already shows these rules |
| [RIDES_NOTE.md](RIDES_NOTE.md) | Personal rides stay off (D18) | Internal |

> **13 December 2026:** the owner approved publishing without counsel's review, on their own responsibility. `/privacy` and `/terms` now show a shorter text based on these drafts (`apps/admin/src/app/legal-text.mjs`). The **⚖** points below are still open for counsel. The comparison below describes the pages before that change.

## What the live `/privacy` and `/terms` pages show today, and how the drafts differ

Source: `apps/admin/src/app/privacy/page.tsx`, `apps/admin/src/app/terms/page.tsx`, `apps/admin/src/app/delete-account/page.tsx`. Both pages say "draft until legal review". The owner decides when the approved texts replace them (an engineering change to the three files and the English dictionary in `apps/admin/src/l10n/en/`).

### `/privacy`

| # | Today | Draft | Why |
|---|---|---|---|
| P1 | Every retention period is "[المدة — قرار D7]" except crash reports (30 days) | Rider position 30 days, chat 90 days, support one year, receipt photos 90 days, codes 30 days, receipts 90 days, join requests one year | D7 was decided on 12 December 2026 |
| P2 | Not mentioned | Rider face photo, "order anything" receipt photos, parcel photos | Built in #179, #186, #187, #190 |
| P3 | Not mentioned | Parcel recipient's name and phone (a third person's data) | Built in #165–#169 |
| P4 | Not mentioned | Device push token and Google Firebase Cloud Messaging | D9, PUSH.md |
| P5 | Not mentioned | Order funnel counts with a one-day salted hash | #193 |
| P6 | Not mentioned | Audit log keeps a network prefix and the browser or app name | #155 |
| P7 | Not mentioned | "Support may read an order's chats" (also shown on every chat screen) | D7 asks counsel to confirm this line |
| P8 | Not mentioned | Hosting provider and country (staging is in Sweden), Firebase, Cloudflare R2 | Transfer outside Egypt needs counsel (D8) |
| P9 | "The Rider sees your address after accepting" | Same, plus: for parcels the Rider sees the sender's and recipient's phones | Matches the parcel API |
| P10 | Not mentioned | Ratings, join requests, "recently viewed" kept on the phone only | #124, #197 |
| P11 | Deletion explained only as "from the app or /delete-account" | Adds what is removed and when deletion is refused (open order, Rider cash or commission) | Matches the API and `/delete-account` |
| P12 | No legal basis, rights detail, authority, minimum age | Placeholders for counsel (Law 151 of 2020, PDPC, age) | D8 |
| P13 | "Maps are on our servers, your location does not go to a map company" | Kept, with the note that Protomaps tiles pass through our server | Still true with MAP-01; counsel may want the hosted tile provider named |

### `/terms`

| # | Today | Draft | Why |
|---|---|---|---|
| T1 | 7 short lines | A full customer agreement (account, ordering, payment, cancellation, chat, ratings, forbidden use, law) | D8 |
| T2 | "Cancel before the Rider picks up the goods; after pickup, contact support" | Same rule, worded as the built button: "Ask support to cancel" opens one support request | Matches FIN-01 |
| T3 | "If there is a problem after delivery, report it" | Adds the 48-hour return window, the shop refunds the goods, the fee is kept unless the Rider was at fault | D4 (12 December 2026) |
| T4 | Not mentioned | "Order anything" rules (1,000 EGP, pin, forbidden goods, refused goods pause the account, 7-day receipt answer, 90-day photo) | D19 |
| T5 | Not mentioned | Parcel rules (D17) | D17 |
| T6 | Not mentioned | Ratings window 7 days | D11 |
| T7 | Not mentioned | Password rules (customers 8–128, no easy passwords, not the phone number) and staff-made accounts in the pilot | D10, #198, D5 |
| T8 | Not mentioned | "Services open area by area"; personal rides not available | Region gates; D18 |
| T9 | Not mentioned | The shop is the seller; Riders are independent contractors | AGENTS.md rules 3–4 |
| T10 | Not mentioned | No discounts, referrals or scheduled orders in the pilot; receipts, not invoices | D12, D13, D15, D16 |

### `/delete-account`

| # | Finding | Action |
|---|---|---|
| X1 | The password field had `minLength={15}`, so a customer with an 8–14 character password (allowed since D10, #188) could not submit the form, although the API accepts it. Play requires the web deletion path to work | Fixed in this branch: the field now asks for at least 8 characters (the API still applies each role's own rule) |

## Gaps in the built product that the texts had to leave open

These are not wording questions: the drafts say "[not built]" where they meet them.

1. **Paying a customer back after an accepted return.** D4 says the shop refunds the goods principal, but no refund flow or ledger row exists (`LiveReturnEvent` writes no money row). Owner: who carries the cash to the customer and how it is recorded.
2. **Paying a Rider back for goods a customer refused ("order anything", D19).** There is no ledger kind for a platform payment to a Rider. Accountant: how it is booked; engineering then adds it.
3. **Pausing the customer's account after a refusal (D19)** is a manual staff action (account suspension), not automatic.
4. **Fee back when the Rider was at fault (D4)**: no flow; a support procedure.
5. **Parcel photo keeping period**: `RETENTION_PARCEL_PHOTOS_DAYS` has no recorded value in D7 (receipts are 90 days).
6. **Rider documents** (licence, ID): no verification screens; storing ID images waits for D8.
7. **Lost goods in transit (D4)** and the amounts (fees, commission, order cash limit, open orders, shop answer minutes): still with the owner and the accountant.

## For counsel, in one list

- Data-protection licence or permit and data transfers outside Egypt (Law 151 of 2020).
- Legal basis per purpose; rights, answer time, the authority for complaints.
- The 48-hour return window against Consumer Protection Law 181 of 2018 (engineering understands it gives 14 days for many goods), and the list of non-returnable goods.
- Platform liability: shop as seller, Riders as independent contractors (labour, social insurance, tax).
- Parcel liability limit ("not insured, at most the delivery fee") — D17.
- Final forbidden-goods list for "order anything" — D19.
- "Support may read an order's chats" — D7.
- Minimum age (18 for Play; the Civil Code age of majority is 21).
- Governing law, courts, dispute resolution in every text.
- Personal rides: licence under Law 87 of 2018 and insurance — D18.
