# Pictures in Cloudflare R2: turn on, check, move, go back

Background: [MEDIA.md](../MEDIA.md). The secret is typed on the server only. Never put it in chat, Git, a ticket or a client build.

## Turn on (staging first)

1. On the server, add to `/opt/tayarak/shared/.env.prod`, with the values from the owner's R2 page:
   ```
   MEDIA_STORAGE=r2
   R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   R2_BUCKET=tayarak
   R2_ACCESS_KEY_ID=<access key id>
   R2_SECRET_ACCESS_KEY=<from the owner's vault, typed here>
   R2_PUBLIC_URL=https://pub-<id>.r2.dev
   NEXT_PUBLIC_MEDIA_ORIGIN=https://pub-<id>.r2.dev
   ```
2. Check the bucket before restarting anything:
   ```
   $compose run --rm --no-deps api node scripts/media.mjs check
   ```
   All four lines must say `ok`: put, head, public read and delete. A `FAIL` line shows only an HTTP status: 401 or 403 means a wrong key or a token not allowed on this bucket; a 403 on public read means public access is off.
3. Rebuild the portal (the policy is built in) and restart: `$compose up -d --build portal api worker`. The API refuses to start if a setting is wrong; `$compose logs api` names it.

## Move the existing pictures

The worker moves them by itself, about 8 every 30 seconds per queue. To see progress or do it now:
```
$compose run --rm --no-deps api node scripts/media.mjs status
$compose run --rm --no-deps api node scripts/media.mjs move
```
There is one line for each kind of picture: product photos (`ProductImage`), shop logos and covers (`ShopImage`), home banners (`HomeBanner`) and clinic pictures (`ClinicImage`). On all four, `onlyInDatabase` falls to 0 and `inBucket` rises. `retiredStillInBucket` falls to 0 too: those are removed pictures that the public address still serves. The backup that runs next is smaller by the same amount.

## Check from outside

- A product picture in the customer app or the portal catalog loads from `pub-….r2.dev` (or the custom domain).
- `curl -sI https://<api domain>/api/product-images/<an approved id>` answers `302` with that address.

## Go back to the database

Approved pictures that were moved exist only in the bucket. Setting `MEDIA_STORAGE=db` alone would make them disappear from the apps. Do not do that. Stay on `r2` and fix the bucket instead. If the bucket must be abandoned, download it first (`aws s3 sync` or `wrangler`), then ask for a reverse move script. None exists today, because nothing needs it.

## Rotate the key

1. In the Cloudflare dashboard: R2 → API Tokens → `tayarak-backend` → Roll, or create a new token with Object Read & Write on `tayarak` only.
2. Replace `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in `.env.prod`, run `media.mjs check`, then `$compose up -d api worker`.
3. Store the new secret in the owner's vault in place of the old one.

## Before launch

- Connect a custom domain to the bucket, set it as `R2_PUBLIC_URL` and `NEXT_PUBLIC_MEDIA_ORIGIN`, and rebuild. Pictures already stored are found by key, so nothing else moves.
- Narrow the bucket's CORS rule to `GET`/`HEAD`. Nothing uploads from a browser.
