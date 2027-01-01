# Google Play Data safety answers — Tayarak 1.0.0

**DRAFT for the owner and counsel.** Answers for the Play Console "Data safety" form of both apps, derived only from [../production/PRIVACY.md](../production/PRIVACY.md) and the code on `main` (1d8dd51): the Prisma schema, the Android manifests, `packages/tayarak_api/lib/push.dart`, `crash_reports.dart`, `funnel` and the photo paths. Every row marked **⚖** must be confirmed by counsel (D8) before the form is submitted, and the form must match the published privacy policy ([legal/PRIVACY_POLICY.md](legal/PRIVACY_POLICY.md)). Rides are off (D18) and are not declared; declare them before rides open.

Play's terms used below: **collected** = sent off the device to us; **shared** = transferred to a third party (service providers acting for us, and transfers the user starts and expects, are not "sharing" under Play's definitions); **optional** = the user can use the app without giving it.

## Section 1 — Overview (both apps)

| Question | Answer | Evidence / note |
|---|---|---|
| Does the app collect or share any required user data types? | **Yes** | |
| Is all user data encrypted in transit? | **Yes** | Release builds refuse a non-HTTPS `API_BASE_URL` (ANDROID_RELEASE.md); Caddy serves TLS. FCM uses HTTPS |
| Do you provide a way for users to request that their data be deleted? | **Yes** | In the app: «حسابي» ← «امسح حسابي»; on the web: `[portal]/delete-account` (phone + password). Orders and cash records are kept under a pseudonymous ID (PRIVACY.md, ACCOUNTS.md F5e) **⚖** |
| Account creation methods | Phone number and password, after a code sent to the person's email; or a Google account (OAuth), once it is turned on (production/GOOGLE_SIGN_IN.md). Staff may still make one during the pilot (D5) | Play also asks for the deletion URL |
| Independent security review (MASA) | No | Optional badge |
| Families policy | Not applicable (18+) | |

## Section 2 — Customer app (`com.tayarak.customer`)

| Data type (Play) | Collected | Shared | Optional | Purposes | What exactly, and where |
|---|---|---|---|---|---|
| **Location → Precise** | Yes | No | Yes (a map pin works without GPS) | App functionality | GPS fix to place a new address; the coordinates of saved addresses (`CustomerAddress`). Foreground only; no background permission |
| **Location → Approximate** | Yes | No | Yes | App functionality; Fraud prevention, security | Same as above (coarse permission is declared). The audit log keeps the network prefix (IPv4 /24, IPv6 /48) **⚖** whether an IP prefix must be declared here |
| **Personal info → Name** | Yes | No | No | App functionality; Account management | `User.name`; for parcels also the recipient's name (another person's data) |
| **Personal info → Phone number** | Yes | No | No | App functionality; Account management; Fraud prevention, security | Sign-in name; parcel recipient's phone; per-phone attempt limits (#198) |
| **Personal info → Email address** | Yes | No | Yes (accounts made by staff have none) | Account management | `User.email`: codes for sign-up and password recovery, or the address of the Google account; removed with the account. Sent through the mail provider |
| **Personal info → Address** | Yes | No | No (needed to order) | App functionality | Saved addresses and the order destination |
| **Personal info → User IDs** | Yes | No | No | App functionality; Account management | Account ID; the Google account ID of a person who signs in with Google |
| **Financial info → Purchase history** | Yes | No | No | App functionality; Account management | Orders, amounts, returns, "order anything" receipts. No card or payment data: there is no in-app payment |
| **Financial info → User payment info** | **No** | | | | Cash on delivery only |
| **Messages → Other in-app messages** | Yes | No | Yes | App functionality; Fraud prevention, security | Order chat and support requests. Staff of the region may read an order's chat (audited) **⚖**. Pharmacy chat without an order (PHARMACY_CHAT.md): read by that pharmacy's staff only, a reported message by regional support; deleted 30 days after it was sent |
| **Photos and videos → Photos** | Yes | No | Yes | App functionality | Parcel problem photos the sender adds to a report (`apps/customer/lib/parcel_photo.dart`), cleaned of EXIF/GPS; photos sent in order chat and pharmacy chat (cleaned the same way, private, pharmacy chat photos deleted after 30 days) |
| **Health and fitness → Health info** | **⚖** Possibly | No | Yes | App functionality | Nothing asks for it, but a customer may describe a medicine or send a prescription photo in pharmacy chat (owner decision, 17 December 2026). Counsel decides whether to declare Health info; engineering recommends declaring it as optional |
| **App activity → App interactions** | Yes | No | No | Analytics | Order funnel: "shop opened", "added to cart", "checkout opened" with the branch ID, kept as daily counts per region plus a one-day salted hash (`FunnelSeen`, deleted the next day). **⚖** whether this counts as collected or as anonymised data; engineering recommends declaring it |
| **App activity → Other user-generated content** | Yes | No | Yes | App functionality | Reviews (up to 500 characters), "order anything" request text, parcel descriptions, return reasons |
| **App activity → In-app search history** | No | | | | Search runs on the server and is not stored |
| **App info and performance → Crash logs** | Yes **only if the build sets `CRASH_REPORTS=true`** | No | No | App functionality (stability) | Error type, scrubbed stack, app version, platform; kept 30 days (`ClientErrorReport`). Owner decides for the 1.0.0 build |
| **Device or other IDs** | Yes | No | No | App functionality | The FCM push token (`DeviceToken`), deleted at sign-out, account deletion or after 90 days unused |
| Contacts, Calendar, Audio, Files, Web browsing, Installed apps | No | | | | |

## Section 3 — Rider app (`com.tayarak.rider`)

| Data type (Play) | Collected | Shared | Optional | Purposes | What exactly, and where |
|---|---|---|---|---|---|
| **Location → Precise** | Yes | No | No (needed to receive offers) | App functionality | Only while "receiving orders" is on, through a location foreground service with a visible notification. Kept 30 days (D7, `RETENTION_RIDER_LOCATION_HOURS=720`). Seen by the customer of the carried order (rounded, not stored) and regional staff |
| **Location → Approximate** | Yes | No | No | App functionality; Fraud prevention, security | As above; audit network prefix **⚖** |
| **Personal info → Name** | Yes | No | No | App functionality; Account management | |
| **Personal info → Phone number** | Yes | No | No | App functionality; Account management; Fraud prevention, security | |
| **Personal info → Email address** | Yes | No | Yes (accounts made by staff have none) | Account management | `User.email`: codes for sign-up and password recovery, or the address of the Google account; removed with the account. Sent through the mail provider |
| **Personal info → User IDs** | Yes | No | No | App functionality; Account management | |
| **Personal info → Other info** | Yes | No | No | App functionality | Vehicle type, account status |
| **Financial info → Other financial info** | Yes | No | No | App functionality; Account management | Cash ledger: shop payments, refunds, collections, commission owed and paid, statements |
| **Photos and videos → Photos** | Yes | No | Partly: the receipt photo is required to record an "order anything" purchase; the face photo and parcel photos are optional in the app | App functionality; Fraud prevention, security | Face photo (`RiderPhoto`, seen by regional staff and the customer during an order); receipt photos (deleted after 90 days); parcel photos. All cleaned of EXIF/GPS, private, PostgreSQL only |
| **Messages → Other in-app messages** | Yes | No | Yes | App functionality; Fraud prevention, security | Order chat, support **⚖** staff review line |
| **App activity → Other actions** | Yes | No | No | App functionality | Offers accepted or left, on-time steps, used for the informational performance indicators (F12.3) |
| **App activity → Other user-generated content** | Yes | No | Yes | App functionality | Failure reports, notes, review reports |
| **App info and performance → Crash logs** | Only if built with `CRASH_REPORTS=true` | No | No | App functionality | As for the customer app |
| **Device or other IDs** | Yes | No | No | App functionality | FCM push token |
| Contacts, Calendar, Audio, Files, Health, Web browsing, Installed apps, Purchase history, Payment info | No | | | | |

## Section 4 — Why "Shared: No" (⚖ counsel confirms)

| Recipient | What it gets | Why it is not "sharing" under Play's definitions |
|---|---|---|
| Hosting provider (AWS, eu-north-1 for staging; production is D1) | Everything, stored on our servers | Service provider processing for us |
| Google sign-in (once turned on) | That the person signed in to Tayarak | The person chooses it; Google sends us their name, email and Google account ID (`User.googleSub`), and we send Google nothing about them |
| Google Firebase Cloud Messaging | Push token, notice title, order ID, notice kind | Service provider; no chat text, amount, address or position (PUSH.md) |
| Cloudflare R2 (if `MEDIA_STORAGE=r2`) | Approved public product pictures only | Service provider; no user data |
| Protomaps (hosted tiles, MAP-01) | Tile requests from our server, not from the phone | Our server proxies; no user identity or position is sent |
| The shop of an order | Its own order lines, no customer phone | The customer starts the order and expects the shop to see it |
| The Rider of an order | Delivery address (parcels: both phones) | The customer starts the order and expects it |
| The customer of an order | The Rider's rounded position and face photo during the order | The Rider goes online and accepts the order |

No advertising SDK, analytics SDK or data broker is in either app. **⚖** Counsel confirms that disclosure to shops and Riders fits the "user-initiated transfer" exception, and that transfers to servers outside Egypt are covered (Law 151 of 2020).

## Section 5 — Points counsel and the owner must confirm before submitting

1. **⚖** The deletion answer "Yes" while orders, the cash ledger and the audit log are kept under a pseudonymous ID (accounting; period from the accountant).
2. **⚖** The order funnel: declared as App interactions / Analytics (recommended) or treated as anonymised.
3. **⚖** The audit log's IP prefix and user agent: declared as Approximate location (recommended) or not.
4. **⚖** "Shared: No" for shops, Riders and service providers (section 4).
5. **⚖** "Support may read an order's chats" appears in the privacy policy, matching Messages → purposes.
6. **Decided (owner, 13 December 2026):** Play builds set `CRASH_REPORTS=true`; keep the Crash logs rows.
7. **Done:** parcel photos are kept 90 days (`RETENTION_PARCEL_PHOTOS_DAYS=90` on the server).
8. **Owner:** whether "order anything" or parcels open at launch. The form describes what the app can collect anyway, so keep the rows.
9. **Owner:** the Rider app's foreground-service (location) declaration and video for Play.
10. **⚖** Pharmacy chat (17 December 2026): whether a customer's free text or photo about a medicine counts as Health info for this form, and the Egyptian rules for sensitive (health) data under Law 151 of 2020. Pharmacy invoices (31 December 2026, closed by default) store the medicines themselves: they are not part of this form until the feature is approved, and the form and the store listing change before it opens.
11. Re-check this form whenever a data type is added (rides, documents, SMS, a payment method).
