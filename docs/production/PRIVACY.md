# Privacy, retention and deletion (roadmap F8)

**Status:** the mechanisms are built. The periods and the legal text are the owner's decisions (D7) and need legal review. Nothing below is legal advice.

## What is collected, and where it lives

| Data | Who | Table | Kept until |
|---|---|---|---|
| Name, phone, password hash | everyone | `User` | Account deletion (F5e) replaces name and phone, scrambles the password, and keeps the ID as a pseudonym |
| Saved addresses with coordinates | customers | `CustomerAddress` | Removed by the customer, or by account deletion |
| Rider position | Riders, only while online | `Rider.latitude/longitude/locationAt` | `RETENTION_RIDER_LOCATION_HOURS` after it was taken (only when the Rider is offline); account deletion |
| Orders, items, destination text and point | customers, shops, Riders | `Order`, `VendorOrder`, `OrderItem` | **Kept** (accounting). After account deletion they name only a pseudonymous ID |
| Cash movements | Riders, shops, customers | `CashLedgerEntry`, acknowledgements, reversal requests | **Kept** (accounting; append-only) |
| Chat (customer ↔ Rider, customer ↔ shop, Rider ↔ shop). With `CHAT_STAFF_INBOX_ENABLED`, support and admins of the order's region can also read it; each view is audited without text, and the apps say so on every chat screen | order participants; staff of the region | `ChatMessage`, `ChatRead`, `ChatNotice`, `ChatBlock`, `ChatHold`; for order-anything requests `AnythingChatMessage`, `AnythingChatRead`, `AnythingChatBlock`, `AnythingChatHold` and `ANYTHING_CHAT_MESSAGE` notices | `RETENTION_CHAT_DAYS` after the order or request finished |
| Pharmacy chat without an order (PHARMACY_CHAT.md): text and photos between a customer and a pharmacy branch's staff; a reported message is readable by support of the region | the customer; that pharmacy's staff; regional support for a reported message | `PharmacyConversation`, `PharmacyChatMessage`, `PharmacyChatPhoto`, `PharmacyChatRead`, `PharmacyChatBlock`, `PharmacyChatReport`, `PharmacyChatNotice` | `RETENTION_PHARMACY_CHAT_DAYS` (default 30) after each message was sent; the conversation row and reports stay |
| Pharmacy invoices (PHARMACY_INVOICES.md, closed by default): the medicines, quantities and prices a pharmacy answered a prescription with | the customer; that pharmacy's staff. The Rider, other shops and platform staff see only its number and amount | `PharmacyInvoice`, `PharmacyInvoiceLine` | medicines and note `RETENTION_PHARMACY_INVOICE_DAYS` after it was ordered or cancelled (no default: the owner has not decided); the number and total are **kept** (accounting) |
| Support requests | customers, Riders | `SupportTicket`, `SupportMessage` | `RETENTION_SUPPORT_DAYS` after resolution |
| Request receipts (idempotency) | everyone | `MutationReceipt` | `RETENTION_RECEIPTS_DAYS` |
| Phone and setup codes (hashed) | everyone | `IdentityChallenge` | `RETENTION_CHALLENGES_DAYS`; phone-only requests already go after 7 days |
| Patients of a clinic (name, phone, optional birth year and sex, times of visits; no medical notes) | the clinic's desk, or a customer who books; seen only by that clinic's doctor and reception ([CLINICS.md](CLINICS.md)) | `ClinicPatient`, `ClinicAppointment` | `RETENTION_CLINIC_DAYS` after the last visit. **Not decided**, so nothing is erased by age yet |
| People a customer books doctors for (name, birth year, sex, optional phone) | the customer; seen by them only, and copied to a clinic when booked there | `CustomerPerson` | until the customer deletes them or the account |
| Complaints about a visit | the customer; read by Tayarak's staff without the patient's name until they write why | `ClinicComplaint` | `RETENTION_CLINIC_DAYS` after the answer |
| Requests to join (name, phone, shop or vehicle, note) | people who ask to become a shop or a Rider | `JoinRequest` | `RETENTION_JOIN_REQUESTS_DAYS` after the request is closed (accepted or declined) |
| Pictures of rejected or removed product images | shops | `ProductImage.bytes` | Deleted at the decision: the database refuses picture bytes on a rejected or removed image (`ProductImage_content`); the record (who uploaded, who decided, why) stays. With `MEDIA_STORAGE=r2`, the media worker deletes the bucket copies within a round (about 30 seconds) |
| "Order anything" receipt photos | Riders photograph the shop's receipt; seen by the customer, the Rider and staff of the region (`private, no-store`) | `AnythingReceiptImage.bytes`, PostgreSQL only, never the public bucket | The picture is cleared `RETENTION_ANYTHING_RECEIPTS_DAYS` after the request was delivered or cancelled (owner decision D7/D19: 90 days). Disputed requests keep it. The row (who took it, when, size, SHA-256), the receipt amount, the cash ledger, the history and the audit log stay; the apps and the portal then say «صورة الفاتورة اتمسحت بعد انتهاء مدة حفظها» and the photo address answers 410 |
| Delivery and return photos of shop orders | Riders (the goods at the door) and customers (what is wrong with a return); seen by the customer, staff of the region, the Rider for a day (their own), and the shop only for returns of its part | `OrderPhoto.bytes`, PostgreSQL only, never the public bucket | The picture is cleared `RETENTION_ORDER_PHOTOS_DAYS` after the order finished, never while a return or a support request on it is open. The row and the ledger stay. The privacy page says 90 days |
| Chat pictures | customers, Riders, shops; seen like the conversation they are in | `ChatPhoto`, `AnythingChatPhoto`, PostgreSQL only, never the public bucket | Deleted with the message (`RETENTION_CHAT_DAYS`) |
| Parcel photos (pickup, handover, return, the sender's problem photos) | Riders and senders; seen by the sender, the Rider carrying the parcel and staff of the region | `ParcelPhoto.bytes`, PostgreSQL only, never the public bucket | The picture is cleared `RETENTION_PARCEL_PHOTOS_DAYS` after the parcel was delivered or cancelled (returned), never inside the 72-hour report window and never while a support request on the parcel is open. The row, the order and the ledger stay; the apps say the photo was deleted |
| Rider photo (face) | Riders, taken by staff at onboarding or by the Rider in the app (waits for staff review; prepared on the phone without camera details or GPS) | `RiderPhoto.bytes`, PostgreSQL only, never the public bucket | Seen only by staff of the Rider's region, the Rider, and a customer while the Rider carries their order (`private, no-store`). Deleted when it is replaced, refused or removed, when the Rider deletes the account and when their sign-up is declined; the record (who, when, why) stays. No time-based period yet (owner decision D7) |
| Sessions | everyone | `AuthSession` | Deleted as they end (F5d) |
| Request limits (hashed keys) | everyone | `AttemptCounter` | Minutes (F5c) |
| Crash reports (no personal data) | apps | `ClientErrorReport` | `CLIENT_ERROR_RETENTION_DAYS`, default 30 |
| Order funnel counts (no personal data): customers per region, Cairo day and step | customer app | `FunnelDailyCount` | **Kept** (anonymous totals) |
| Order funnel "already counted today" markers: a SHA-256 hash of (that day's random salt, customer ID, region, step), and the day's salt | customers, in regions with real shop orders | `FunnelSeen`, `FunnelDaySalt` | Until the first funnel event of the next Cairo day (at most about 48 hours); the salt goes with them, so the hashes can no longer be linked to anyone |
| Audit log (who did what, no message text) | staff and users | `AuditLog` | **Kept** (accountability) |
| Audit log: the network prefix (IPv4 /24, IPv6 /48, never the full address) and browser or app name of each audited action | staff, shops, Riders, customers | `AuditLog.ipPrefix`, `AuditLog.userAgent` | **Kept** with the audit log |
| Server logs. The API writes route patterns, without query strings, phones, places or tokens. The database names the rule that refused a row without its values (`log_error_verbosity=terse`), and the road servers write no request lines. Caddy writes a line only when the API or the portal does not answer: the path with its record IDs and the network prefix of the caller's address, without the query, the headers or a map tile's numbers | everyone who uses the apps or the portal | container logs | Rotated at 5 × 10 MB per service (`x-logging` in `deploy/compose.prod.yml`), 3 × 10 MB for each road server |
| Backups | — | `backups` volume | `BACKUP_KEEP` base backups. Deleted data stays in older backups until they rotate out; restore runbook says to re-run deletion after a restore |

## The daily purge

- **Where it runs:** the `retention` service in `deploy/compose.prod.yml` runs `apps/api/scripts/retention.mjs` once a day.
- **As whom:** the `tayarak_retention` login. `deploy/db/grants.sql` lets it delete only from the purge tables, clear only the Rider position columns, and clear only the picture (`bytes`, with `bytesDeletedAt`) of receipt and parcel photos. It cannot read those pictures, remove their rows, or touch orders, requests, the ledger or the audit log. Database triggers refuse any other change to a private photo, from any login.
- **What it prints:** counts only.
- **On the staff health page:** only a complete run counts. After a dry run, or a run in which a category failed, the page keeps the time of the last complete one, and calls it late after 26 hours. `$compose logs retention` names the category.
- **Missing periods:** a period that is not set deletes nothing, and the run says so.
- **Before using it:** run it once with `--dry-run`.

## Deleting an account

- **Where:**
  - in the app: «حسابي» ← «امسح حسابي»;
  - on the web: `/delete-account`, with phone and password.

  Google Play needs both.
- **Who:** customers and Riders. Shops and staff ask an administrator, who disables the account.
- **When it is refused:** while an order or an order-anything request is open, or while a Rider still has goods cash to settle, or owes commission or a fault charge. The delivery fees a Rider keeps do not count.
- **What is removed and what stays:** see «Deleting an account» in `docs/ACCOUNTS.md`.

## Owner decisions still needed (D7)

- **Retention periods:** a value for each `RETENTION_*` setting.
- **Patients of clinics:** a value for `RETENTION_CLINIC_DAYS`, before a real clinic is added.
- **Legal texts:** the controller's legal name and address, a contact email, and legal review of `/privacy` and `/terms` (drafts).
- **Accounting retention:** how long orders and the ledger must be kept (accountant), after which they could be anonymised further.
- **Rider location in backups:** whether the position should also be excluded from backups (it is cleared in the live database by the purge).

## Ratings and reviews (F10.5)

- A review keeps the order, the subject (shop branch or rider), the stars, an optional comment of up to 500 characters and the writer's user id. The writer is never shown to shops, riders or other customers; staff of the region see the text, not the writer.
- Shops and customers see only published reviews of real orders (synthetic orders never count). Rider ratings are private: the rider and staff see an average and a count.
- When an account is deleted the comment is erased in the same transaction; the stars stay so that averages do not change.
- `REVIEW_WINDOW_DAYS` (owner decision, no default) sets how long after delivery a customer may rate or edit. Unset keeps reviews closed.

## Order funnel (F13.13)

The customer app tells the service when a customer opens a shop, puts a first product of that shop in the cart, or opens checkout (METRICS.md, "Order funnel"). What is sent and kept is deliberately small:

- **Sent:** the step and, for the first two, the shop's branch ID, over the signed-in session. No device ID, advertising ID, session ID, position, product or search text. Nothing is stored or queued on the phone; a send that fails (offline) is dropped. Staff accounts and signed-out visitors send nothing.
- **Kept:** one number per region, Cairo day and step (`FunnelDailyCount`). The branch and the customer are not stored with it.
- **Counting each customer once a day** needs a marker: a SHA-256 hash of that day's random salt, the customer ID, the region and the step (`FunnelSeen`). The salt (`FunnelDaySalt`) is created per Cairo day and deleted, with that day's markers, by the first event of the next day; after that the markers cannot be traced to anyone, because the salt is gone. Until then the day's salt lives in the same database as the markers, so during that day (and until the first event of the next one) someone with read access to the database could recompute a known customer's hash and see whether they reached a step that day; database access is limited to the service roles (SECURITY.md). The API's app login may delete only these two funnel tables among the new ones (`deploy/db/grants.sql`).
- **Where:** only regions where real shop orders are open; sandbox browsing is not counted.
- **Who sees it:** admins of the region and super admins, as totals on `/overview`. Small numbers in a new region are still totals of customer-days, not people; nothing links them to an account.
- **Account deletion:** nothing to delete; the counts hold no personal data, and a deleted customer's marker of the current day expires the next day.
