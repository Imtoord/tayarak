# Pictures and object storage

How Tayarak stores and serves pictures, and how the Cloudflare R2 bucket is wired in.

## What exists

| Picture | Who sends it | Where it lives | Who may see it |
|---|---|---|---|
| Product picture, waiting for review | pharmacy (portal) | PostgreSQL only (`ProductImage.bytes`) | the shop, staff (`product-images/:id/preview`) |
| Product picture, approved | shop or staff at once; a pharmacy after review | PostgreSQL in `db` mode; the public R2 bucket in `r2` mode | everyone, like a shop window |
| Small copy of an approved product picture | made by the API | with the full picture | everyone |
| Home banner (`HomeBanner`) | region staff (portal) | the database, or the bucket in `r2` mode | everyone while it is up |
| Shop logo and cover (`ShopImage`), waiting / approved | shop (catalog page) or staff (shops page) | like product pictures: the database while waiting; the database or the bucket once approved | waiting: the shop and staff of its regions; approved: everyone, while the shop is active |
| Clinic picture (`ClinicImage`) | staff (portal), so no review step | the database, or the bucket in `r2` mode | everyone who has its address, also while the clinic is switched off; it holds no patient |
| Rider photo (`RiderPhoto`) | staff (portal), or the Rider (app) with staff review | PostgreSQL only | staff of the region, the Rider, the customer while the Rider carries their order |
| "Order anything" receipt photo | Rider | PostgreSQL only (`AnythingReceiptImage`), in both modes; the picture is cleared `RETENTION_ANYTHING_RECEIPTS_DAYS` after the request finished | the customer, the Rider, staff. **Never** in the public bucket |
| Chat picture (`ChatPhoto`, `AnythingChatPhoto`) | either side of an order conversation | PostgreSQL only, in both modes; deleted with its message (CHAT.md) | the people of that conversation while it is open to them, and staff through the inbox. **Never** in the public bucket |
| Delivery photo (`OrderPhoto`, stage `DELIVERY`) | the Rider, optional, with the goods or within an hour of the delivery; at most 3 | PostgreSQL only, append-only; the picture is cleared `RETENTION_ORDER_PHOTOS_DAYS` after the order finished | the customer, the Rider for a day, staff of the region. Not the shop: it shows the customer's door |
| Return photo (`OrderPhoto`, stage `RETURN`) | the customer, optional, until support answers the return; at most 3 | as above, and never cleared while a return or a support request on the order is open | the customer, that shop, staff of the region |
| Parcel photo (`ParcelPhoto`) | Rider at pickup, handover or return; sender with a problem report | PostgreSQL only, in both modes, append-only; the picture is cleared `RETENTION_PARCEL_PHOTOS_DAYS` after the parcel finished | the sender, the Rider carrying it (not the sender's photos), staff of the region. **Never** in the public bucket (PARCELS.md, "Photos") |

Every picture is a JPEG. The client shrinks it first, to about 200 kB or less: the portal redraws it at up to 1200 pixels a side (`picture.mjs`), and both apps turn it upright and save it again at up to 1280 (`packages/tayarak_api/lib/photo.dart`; a receipt keeps 1600, so small print stays readable). Only a picture full of detail goes above that, up to 390 kB. Redrawing also drops the place and device data. The API then rebuilds it from only the parts that draw it (`commerce/jpeg.ts`), so camera data, GPS and hidden content never reach the database, the bucket or a customer, whatever the client sent.

## Shop logos and covers

Each shop (vendor) can have one logo and one cover, with the same rule as product pictures: what a shop or staff send shows at once, and only a pharmacy's waits for an administrator of one of its regions. The portal crops in the browser before sending: logos square, covers wide (1.5 to 4 times as wide as high). The API refuses other shapes.

- **Customers see them:** the logo next to the shop's name in the shop list, in search and in favorites; the cover across the top of the shop's page.
- **Payloads:** shop payloads (`catalog/branches`, `catalog/search`, favorites) carry `vendor.logo` and `vendor.cover`, each `{ imageId, imageUrl, thumbUrl }` or null.
- **Staff:** the vendors list carries `pictures.logo` and `pictures.cover` (shown, waiting, why refused). `admin/regions/:id/shop-images-to-review` lists those waiting.
- **Bucket keys:** `shops/<imageId>/full.jpg` and `small.jpg`.

## Home banners

Region staff put up to 10 wide banners at the top of the customer home (portal page **بانرات الرئيسية**). Each banner has:

- a title, which screen readers say;
- optionally, words drawn on the picture: a headline (up to 40 characters) and a small red label (up to 24);
- optionally, a shop that it opens;
- an order;
- optional start and end times.

Staff make banners themselves, so there is no review step. They can edit everything but the picture (`PATCH banners/:id`, recorded as `BANNER_EDITED`); to show another picture, add a new banner and take the old one down. A banner for a shop that cannot take orders (shut by staff, vendor off, pharmacy) is left out automatically, and the staff list says so («المحل مقفول، البانر مستخبي», `shopClosed`) instead of calling it live. Taking a banner down keeps who, when and why, and drops the picture.

While a region has no banner, the customer home shows its fixed artwork as before. The carousel moves to the next banner every two seconds (owner, 17 December 2026) and starts again after the last. It holds still while a finger is on it and for four seconds after, and never moves by itself when the phone asks for less motion or a screen reader is on. The customer can also swipe or use the dots, which are 44-point targets.

- API: `POST admin/regions/:id/banners?title=…&branchId=…&sortOrder=…&startsAt=…&endsAt=…` with the JPEG as body; `GET admin/regions/:id/banners`; `DELETE banners/:id`; `GET catalog/banners?regionId=` for customers; public `GET banner-images/:id`.
- Bucket keys: `banners/<id>/full.jpg` and `small.jpg`.

## Rider photos (private)

A Rider's photo comes from one of two places:

- **Staff of the Rider's region** take it on the portal's Riders page, when they check the Rider's identity in person. It is in use at once. The portal crops it square in the browser.
- **The Rider** takes it in the app («صورتي» in the account section), with the front camera. It waits for staff of the region (`PENDING`), who compare it with the Rider they know and approve or refuse it on the same Riders page. The photo in use stays until they approve, so a photo of somebody else never reaches a customer. A refusal carries a reason, which the Rider sees. A newer photo replaces one still waiting, and a photo staff take in person settles one that waits. A Rider can send at most 10 photos an hour.

Before sending, the app prepares the photo on the phone (`squareFace` in `apps/rider/lib/rider_photo_screen.dart`, with the pure-Dart `image` package, MIT): it turns the picture upright from the camera's orientation note, keeps the centred square, shrinks it to 800 pixels a side, and saves it again as a JPEG without camera details or GPS position, at the highest quality that fits in 380 KB. A 1600-pixel phone photo of about 1 MB usually becomes 60–150 KB. The service still checks it with `cleanJpeg` and the square-shape rule.

The photo is personal data, so it stays in PostgreSQL. It is never in the bucket, never cached and never at a public address. It can be seen by:

- staff of the Rider's region (`GET admin/riders/:id/photo`);
- the Rider (`GET rider/photo`, shown in the app's account section, and `GET rider/photo/waiting` for a photo they sent that waits);
- the customer of an order the Rider is carrying right now (`GET orders/:id/rider-photo`), under the same rule as live tracking: a confirmed order, picked up or on its way, with no open cancellation or dispute, the route not frozen, and the Rider active. The tracking screen asks for it once and drops it when the order ends.

Replacing, refusing or removing a photo keeps who, when and why, and drops the picture (`RiderPhoto_state`). Deleting the Rider's account and declining their sign-up drop both pictures, the one in use and the one waiting. At most one photo is in use and one waits for each Rider (`RiderPhoto_one_in_use`, `RiderPhoto_one_waiting`).

API for the Rider's own photo: `POST rider/photo` with the JPEG as body (an `Idempotency-Key` makes a retry the same photo); `GET rider/photo/status` (`inUse`, `waitingSince`, `refusedBecause`; `inUse` stays true through any number of refused new photos). For staff: `GET admin/regions/:id/rider-photos-to-review`, `GET rider-photos/:id` (the waiting photo), `POST rider-photos/:id/review {approve, reason}`; the Riders list carries `waitingPhotoId`. Audit: `RIDER_PHOTO_SUBMITTED`, `RIDER_PHOTO_APPROVED`, `RIDER_PHOTO_REJECTED`.

## Small copies

When staff approve a picture (or upload one themselves), the API makes a small copy of at most 480 pixels a side (`media/thumbnail.ts`, plain JavaScript through `jpeg-js`, no native image library). It is made from the approved picture itself, so it cannot show anything staff did not see. Lists, cards, carts, favorites and search load the small copy. In the customer app, `ProductPicture` loads the full picture only where it is drawn at more than about 560 physical pixels. On a typical phone picture, the small copy is under a fifth of the full one (`test/media.test.mjs`).

Pictures approved before this change get their small copy from the media worker.

## Modes (`MEDIA_STORAGE`)

- **`db`** (default): everything stays in PostgreSQL and the API serves it. Nothing outside is needed. Right for local work, tests and the offline demo.
- **`r2`**: once a picture is approved, the media worker (`media/media.ts`, every 30 seconds and right after each approval or removal):
  1. uploads `products/<imageId>/full.jpg` and `products/<imageId>/small.jpg` with `Cache-Control: public, max-age=31536000, immutable`;
  2. reads both sizes back;
  3. only then sets `storedAt` and drops both copies from the database.

  If the bucket fails, the picture stays in the database and is still served from there; the next round tries again. Refused, removed and replaced pictures have their bucket copies deleted, after which `storedAt` returns to null. A picture removed while it uploads is taken back out at once.

The database enforces the rules (`ProductImage_content`): a picture waiting for review can never be marked stored; an approved one is always in the database or the bucket; a refused or removed one keeps no content.

A new picture always gets a new id, so a bucket address never changes content and caches may keep it for a year.

## How clients find a picture

Every product payload (shop page, search, cart, favorites, reorder, merchant and staff catalog) has:

- `imageId`: unchanged, for older app versions;
- `imageUrl`, `thumbUrl`: the bucket's https address once the picture is there, otherwise a path relative to the API base (`product-images/<id>` and `product-images/<id>?size=small`).

The apps resolve these against `API_BASE_URL`, and the portal through its `/api` proxy (`pictureSrc`). Both accept only an https address or that exact path. The older route `GET api/product-images/:id[?size=small]` still works: it serves from the database, or redirects (302, cached for a day) to the bucket.

## The bucket

| Setting | Value |
|---|---|
| Provider | Cloudflare R2, owner's account, bucket `tayarak` (location ENAM) |
| Access | An API token limited to this bucket (Object Read & Write), used only by the API on the server |
| Public address | `r2.dev` development address for staging. **Before launch:** a custom domain on Cloudflare. r2.dev is rate limited, has no CDN cache and refuses requests that look automated |
| CORS | Not needed: the apps and the portal only load pictures, and nothing uploads from a browser. The owner may narrow the bucket's CORS rule to `GET`/`HEAD` |
| Cost | Free tier: 10 GB stored, 1M writes and 10M reads a month, no egress fees. At about 150 kB per product (full and small), 10 GB holds about 65,000 products |

Settings: `MEDIA_STORAGE`, `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_URL`. For the portal build, also `NEXT_PUBLIC_MEDIA_ORIGIN`, which adds the address to the portal's `img-src` policy and to nothing else. The API refuses to start in `r2` mode while any of them is missing or malformed (`mediaProblems`), and names the setting, never its value. The client is a small AWS Signature V4 signer over `fetch` (`media/s3.ts`), checked against the AWS documentation's examples, so no AWS SDK is added.

The steps to turn it on, check it, move the existing pictures and go back are in [runbooks/media.md](runbooks/media.md).

## Not in the public bucket, by design

- Pictures waiting for review.
- Receipt photos and parcel photos, and any future identity documents, proof-of-delivery or return photos or chat attachments.

## Private photos: why they stay in PostgreSQL, and how they are deleted

Receipt photos and parcel photos stay in PostgreSQL in both modes; `MEDIA_STORAGE=r2` moves only public pictures. This was weighed on 12 December 2026 (D7/D19):

- **The only bucket is public.** `R2_BUCKET` is served at `R2_PUBLIC_URL` to anyone with the address. A private photo must never be there, even under an unguessable key.
- **A private bucket is a larger change than the volume needs.** It would need its own bucket and token (`R2_PRIVATE_BUCKET` and keys), a GET in the signer (today it only puts, checks and deletes), a worker that moves photos and verifies them like public pictures, every read proxied through the API after the access check, and the retention job holding bucket credentials so that it can delete objects. Each of those is a new way to leak or orphan a photo.
- **The volume is small and bounded.** A photo is at most 400 kB (usually 60–150 kB), at most 10 receipt photos per request and 3 per parcel step, and the pictures are cleared after the retention period. At 1,000 requests a day with one 100 kB receipt each, 90 days is about 9 GB; the prelaunch volume is far below that, and the nightly backups already cover the database.
- **Reads already go through the API's checks** (`private, no-store`), with no public address to leak.

Move them to a private bucket only when the database size calls for it; the steps above are the plan.

**Deletion.** The daily retention job (`scripts/retention.mjs`, as `tayarak_retention`) clears the picture of a receipt photo `RETENTION_ANYTHING_RECEIPTS_DAYS` after its request was delivered or cancelled (disputed requests keep it), and of a parcel photo `RETENTION_PARCEL_PHOTOS_DAYS` after its parcel was delivered or cancelled, outside the 72-hour report window and with no open support request. It sets `bytes` to null and `bytesDeletedAt` to the time; the row stays, because the cash ledger and history name the photo (`AnythingOrder.receiptImageId` may not point at a removed row) and the id, size, SHA-256 and uploader are the record that a photo existed. Triggers (`private_photo_clear_only`) refuse any other change to either table, and any removal of a row, from any login. The API then answers 410 for the picture and carries `receiptImageDeletedAt` (request) or `deletedAt` (each parcel photo), and the apps and the portal show «الصورة اتمسحت بعد انتهاء مدة حفظها» instead of an error. Older backups keep a cleared picture until they rotate out (PRIVACY.md).
- Prescriptions: pharmacy stays blocked.
