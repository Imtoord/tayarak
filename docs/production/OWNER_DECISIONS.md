# Owner decisions

This is the one list of decisions that only the owner (with the accountant or counsel where noted) can make.

Until a decision is made:
- the affected behaviour stays **off**;
- its setting has **no default**;
- startup refuses a half-filled setting, where there is one.

Engineers must not fill these in. D1–D10 come from PRODUCTION_ROADMAP.md, and GO_NO_GO.md tracks them for launch.

| # | Decision | Who | What stays off until then | Where it is set |
|---|---|---|---|---|
| D1 | Hosting provider, country and monthly budget | Owner | Staging and production servers | DEPLOYMENT_PLAN.md |
| D2 | Routing engine: self-hosted OSRM (built and documented) or a hosted API | Owner | Real road quotes (`ROUTES_PROVIDER` unset means no quote) | `ROUTES_PROVIDER`, `OSRM_ENDPOINTS`, ROUTING.md |
| D3 | Launch region and its exact boundary | Owner | Real orders (`LIVE_COD_REGIONS` empty) | `/regions`, `LIVE_COD_REGIONS` |
| D4 | Return window after delivery and who refunds a returned product; when commission falls due (overdue Riders get no new offers); delivery fees and commission per vehicle; order cash limit; open orders per customer; shop answer time; accounting week; lost-goods and unpaid-commission rules | Owner + accountant | Real orders | `/pricing`, `LIVE_COD_*`, LIVE_COD.md, `LIVE_RETURN_WINDOW_HOURS`, `LIVE_COD_COMMISSION_DUE_DAYS` |
| D5 | Pilot customer onboarding: SMS provider, or staff-made accounts | Owner | Customer self sign-up by SMS. Riders and customers sign up by email code instead (owner, 14 December 2026; RIDER_SIGN_UP.md, CUSTOMER_SIGN_UP.md), with no limit on a new customer's first order | `SMS_*`, `CUSTOMER_STAFF_ONBOARDING` |
| D6 | ~~Final Android application IDs~~ (made, see below), who holds the upload key, Play account type | Owner | Signed release builds | ANDROID_RELEASE.md, `key.properties` (never in Git) |
| D7 | Retention periods (GPS, chat, support, receipts, challenges, logs) and account-deletion rules | Owner + counsel | Purging (each unset period deletes nothing); real-order chat (`LIVE_CHAT_ENABLED`), the staff chat inbox (`CHAT_STAFF_INBOX_ENABLED`) and the support desk (`SUPPORT_DESK_ENABLED`) stay off until chat and support retention is set | `RETENTION_*`, PRIVACY.md |
| D8 | Data-protection licence, transfer permits, terms and privacy texts | Counsel | Public launch | `/privacy`, `/terms` |
| D9 | ~~Push notifications (FCM) now or after the pilot~~ (made, see below) | Owner | — | `PUSH_PROVIDER`, `FCM_PROJECT_ID`, `FCM_CREDENTIALS_FILE`, PUSH.md |
| D10 | Customer password minimum (now 15 characters) | Owner | — (the current value stays) | identity |
| D11 | How long after delivery a customer may rate a shop or Rider | Owner | Reviews (refused while unset) | `REVIEW_WINDOW_DAYS` |
| D12 | Coupons and promotions: who funds each discount (platform or merchant); accounting treatment of a discount against goods principal, delivery fee and commission; stacking rules | Owner + accountant | Applying any discount to a real order | to be added with the promotions slice |
| D13 | Referral and loyalty rewards: reward value, qualifying order, expiry, reversal | Owner + accountant | Granting any reward | to be added with the referrals slice |
| D14 | Product substitutions: may a replacement cost more than the original, and up to how much without asking the customer again | Owner | Price-changing substitutions | to be added with the substitutions slice |
| D15 | Scheduled orders: slot length, how far ahead, capacity per slot, whether stock is held until the slot | Owner | Scheduled orders | to be added with the scheduled-orders slice |
| D16 | Electronic tax invoicing (ETA) integration, if required for the business | Owner + accountant | Anything called an "invoice". The portal shows receipts only. | — |
| D17 | Parcel delivery: prohibited items, parcel pricing, maximum weight and value, liability for a lost or damaged parcel, whether a return to the sender costs extra | Owner + counsel | **Decided 2026-12-11:** follow Uber, DiDi and inDrive (comparison and sources in PARCELS.md). Parcels stay off until the owner names a region in `PARCEL_REGIONS`; counsel reads the liability wording before launch | `parcelPolicy` in parcel-config.ts, `PARCEL_REGIONS`, PARCELS.md |
| D18 | Personal rides (مشوار شخصي): the licence passenger transport needs (Law 87 of 2018) and insurance; which vehicles may carry a passenger; fare and commission per vehicle; cancellation fee, if any | Owner + counsel | Turning rides on anywhere (`LIVE_RIDE_REGIONS` empty) | `LIVE_RIDE_REGIONS`, ride tariffs in the portal, PERSONAL_RIDE.md |
| D19 | "Order anything" (اطلب أي حاجة): the most a Rider may spend on one request; whether the shop must be pinned or a fixed distance is priced; who carries goods a customer refuses after the Rider bought them; how long receipt photos are kept; the final list of forbidden goods | Owner + accountant + counsel | The service in any region (`ANYTHING_ORDERS_REGIONS` empty) | `ANYTHING_*`, ANYTHING_ORDERS.md |
| D20 | Shop pickup (استلام من المحل, rules approved 15 December 2026): commission on pickup goods is answered (see "Made", 25 December 2026); still open: do pickup orders count for referrals; do in-app returns open for them; do repeated no-shows pause a customer | Owner + accountant | Nothing (built with no referral exclusion, returns via the shop/support); opening the `SHOP_PICKUP` switch per region is a separate owner step | `SHOP_PICKUP` region switch, SHOP_PICKUP.md |

## Made

| # | Decision | Date | How it was made |
|---|---|---|---|
| D1 (staging only) | One AWS EC2 t3.small in eu-north-1 (Stockholm) for staging, paid from the account's credits, with a $25 monthly budget alert. Production hosting is still open. | 9 December 2026 | The owner chose the size; DEPLOYMENT_PLAN.md |
| D6 (IDs only) | `com.tayarak.customer` and `com.tayarak.rider`. The upload key holder and the Play account type are still open. | 9 December 2026 | The owner registered these IDs in the Firebase project `tayarak-19ed6` |
| D9 | Push through FCM now, Android only. iOS waits for a Mac and an Apple Developer account. | 9 December 2026 | The owner created the Firebase project and asked for push to be connected (PUSH.md) |
| D2 | Self-hosted OSRM (`ROUTES_PROVIDER=osrm`). Motorcycle uses the car graph only after the real-trip check; tuk-tuk stays off for the pilot. | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D4 | Accounting week from Saturday (`LIVE_COD_WEEK_START=SATURDAY`); commission falls due 3 days after the weekly statement (`LIVE_COD_COMMISSION_DUE_DAYS=3`); returns within 48 hours of delivery (`LIVE_RETURN_WINDOW_HOURS=48`), the shop refunds the goods principal and the delivery fee is kept unless the Rider was at fault. Fee and commission amounts stay with the accountant. | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D7 | Rider position 30 days (`RETENTION_RIDER_LOCATION_HOURS=720`), chat 90 days, support one year, idempotency receipts and receipt photos 90 days, codes 30 days, closed join requests one year. Chat (`LIVE_CHAT_ENABLED`), the staff chat inbox and the support desk may be turned on. Counsel still confirms the texts, including "support may review chats". | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D10 | Customers: 8–128 characters, with the easy-password checks (SEC-22). Staff, shops and Riders keep 15. | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D10 (Riders) | Riders too: 8–128 characters, like customers. Staff and shops keep 15. | 15 December 2026 | Owner: "انا محتاجهم الاتنين يكونوا 8" |
| D11 | A shop or Rider may be rated up to 7 days after delivery (`REVIEW_WINDOW_DAYS=7`). | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D12, D13, D15 | No discounts, no referral rewards and no scheduled orders in the pilot: the built features stay off. | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D5 | No SMS. Every code goes by email: sign-up and recovery by email address; a phone account's recovery and phone-change codes to the email on the account; staff set the email of shop, Rider and staff accounts. Phone sign-up and the SMS settings are removed. | 18 December 2026 | The owner: "الغي الـ SMS واستبدلها بالإيميل"; ACCOUNTS.md |
| D12 (shop discounts) | Real cash orders may take a product discount a shop funds on its own goods: the shop is paid, and the Rider collects, the goods minus the discount; fee and commission unchanged. Platform and delivery-fee discounts stay off. Turning it on (`PROMOTIONS_ACCOUNTING_APPROVED=true`) on staging or production waits for the accountant. | 17 December 2026 | The owner approved engineering's recommendation in the full test plan ("نفذ كل حاجه"); PROMOTIONS.md |
| D14 | Every price increase asks the customer (as built). | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| D19 | Spending limit 1,000 EGP per request (`ANYTHING_MAX_GOODS_PIASTERS=100000`); the shop must be pinned (`ANYTHING_UNPINNED_ROUTE_METERS` unset); goods a customer refuses after purchase are paid back to the Rider by the platform after support review, and the customer's account is paused; receipt photos kept 90 days; the built forbidden-word list plus pharmacy goods. Regions open with `ANYTHING_ORDERS_REGIONS`. | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| Variants | Sizes and add-ons: each size and each add-on has its own price, chosen per shop. | 12 December 2026 | The owner accepted engineering's recommended answers ("نفذ") |
| Item removal | A customer may remove an item (a whole line or fewer units) from a placed real order while that shop still prepares it; stock goes back, goods totals are recomputed, the delivery fee and commission stay as quoted (ORDER_ITEM_REMOVAL.md). | 17 December 2026 | The owner asked for it and approved engineering's recommended rules |
| Pharmacy chat | Customers may talk to a pharmacy branch without an order, with text and photos both ways; pharmacy orders stay off and nothing is sold, priced or reserved through it. Messages and photos are deleted after 30 days (`RETENTION_PHARMACY_CHAT_DAYS`, default 30). Per-region switch `PHARMACY_CHAT`, closed until a super admin opens it at `/rollout`. Counsel still confirms the privacy wording and the health-data question (PHARMACY_CHAT.md). | 17 December 2026 | The owner accepted the responsibility: «اعملها على مسؤوليتي» |
| Home services | Every service is always on the customer's home, in the same eight places: restaurants, supermarkets, pharmacies, personal ride, order anything, parcels, bakeries, other shops. One that is not open in the area says so when it is pressed. Personal rides and pharmacy chat open on the test server for the pilot area. A public launch of rides still waits for the licence and the insurance (D18). Medicine orders stay off. | 24 December 2026 | The owner: «عايزين نرجعهم ويبقوا شغالين» |
| Shop commission | One page «العمولة» holds every commission: deliveries and rides per vehicle, and each shop's own percentage of its goods, set from the portal and 0 % until changed ([SHOP_COMMISSION.md](SHOP_COMMISSION.md)). Engineering's part: new orders only, pickup included, the shop is paid in full and pays the platform separately, a shop with unpaid commission is not blocked. | 25 December 2026 | The owner asked for it; the rules under "Engineering's part" were left to engineering's recommendation |
| Services on the test server | In the pilot area: pharmacy chat, shop chat before the order and shop pickup are open, with a demo pharmacy, bakery and supermarket. Shop discounts, scheduled orders and referral rewards stay closed. | 25 December 2026 | The owner asked for it |
| Pharmacy invoices | A pharmacy answers a prescription photo with a numbered, priced invoice; only its customer opens it, it has no time limit, it is ordered once, and it goes in the same cart and order as products of other shops ([PHARMACY_INVOICES.md](PHARMACY_INVOICES.md)). Built and tried **on synthetic data only, closed by default**; it is not opened to real people before counsel and a licensed pharmacist approve. Open for the owner: how long medicine names are kept (`RETENTION_PHARMACY_INVOICE_DAYS`). | 31 December 2026 | The owner: «تمام عدل», after the drawings |
| One person for money | One staff member is enough to confirm what a shop or a Rider pays Tayarak, a waiver, a cancelled row, a Rider fault and a refused purchase paid back. Money paid to a customer, a shop or a Rider is still answered by the person who received it. Activating a coupon or a referral campaign still needs a second staff member. | 25 December 2026 | The owner: two people are not needed, there is only one now (SHOP_COMMISSION.md, LEDGER.md; migration `20261226100000_one_person_money`) |

## How to record a decision

1. Write the decision and its date in this table, or in the doc it points to.
2. Set the named settings on the server (never in Git), and restart the API. Startup refuses a half-filled setting.
3. Note it in EXECUTION_STATUS.md.

## Recommended answers (engineering, 2026-12-08)

These were recommendations. On 12 December 2026 the owner accepted them for D2, D4, D7, D10–D15, D19 and variants (see "Made"); D1 (production), D3, D5, D6 (upload key), D8, D16, D17 (region) and D18 are still open.

| # | Recommendation |
|---|---|
| D1 | One EC2 instance (t3.medium, 40 GB) for staging, the same shape for the pilot; data location to be checked with counsel (D8). |
| D2 | Self-hosted OSRM. Motorcycle on the car graph only after the real-trip check; tuk-tuk off for the pilot. |
| D3 | One small first area, drawn on `/regions`. |
| D4 | Week from Saturday; commission due 3 days after the weekly statement (`LIVE_COD_COMMISSION_DUE_DAYS=3`); returns within 48 hours of delivery (`LIVE_RETURN_WINDOW_HOURS=48`) with the shop refunding the goods principal and the delivery fee kept unless the Rider was at fault. Amounts with the accountant. |
| D5 | Staff-made customer accounts for the pilot (`CUSTOMER_STAFF_ONBOARDING=true`); an Egyptian SMS provider before a public launch. |
| D6 | `com.tayarak.customer` and `com.tayarak.rider`; a company Play account; the upload key kept only by the owner. |
| D7 | Rider position 30 days, chat 90 days, support one year, receipts 90 days, codes 30 days; then `LIVE_CHAT_ENABLED`, `CHAT_STAFF_INBOX_ENABLED` and `SUPPORT_DESK_ENABLED` can be turned on. Counsel to confirm, including the line "support may review chats". |
| D8 | Counsel completes the drafts at `/privacy` and `/terms`, the Rider and shop agreements and the return policy. |
| D9 | FCM now: real orders otherwise depend on the app being open. |
| D10 | 8 characters for customers, with the new easy-password checks. |
| D11 | 7 days after delivery. |
| D12 | No discounts on real orders in the pilot. |
| D13 | No referral rewards in the pilot. |
| D14 | Every price increase asks the customer (as built). |
| D15 | 30-minute slots, up to 2 days ahead, no stock held; open after the pilot. |
| D16 | Receipts only; the accountant says whether e-invoicing is required. |
| D19 | Spending limit 1,000 EGP per request for the pilot; shop pin required (leave `ANYTHING_UNPINNED_ROUTE_METERS` unset); a refused purchase is paid back to the Rider by the platform after support review, and the customer's account is paused; receipt photos kept 90 days like other receipts (D7); the built word list plus pharmacy goods. |
| Variants | Sizes and add-ons only for restaurants, priced per option, decided per shop; until decided, each size is its own product. |

