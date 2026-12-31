# Per-region rollout (roadmap F13.8)

**Status:** built. The portal page is `/rollout` ("تشغيل الخدمات"). Code: `apps/api/src/management/region-services.ts`. Tests: `apps/api/test/region-rollout.test.mjs`, `apps/admin/test/rollout.test.mjs`.

## Two gates, safety first

1. **Server settings (outer gate).** Each service opens only where its setting names the region (SERVICES_AND_ENV.md):

   | Service | Setting | Portal name |
   |---|---|---|
   | `SHOP_ORDERS` | `LIVE_COD_REGIONS` with its money rules | طلبات المحلات |
   | `ANYTHING_ORDERS` | `ANYTHING_ORDERS_REGIONS` (+ `LIVE_COD_REGIONS`) | اطلب أي حاجة |
   | `PARCELS` | `PARCEL_REGIONS` (+ `LIVE_COD_REGIONS`) | توصيل طرد |
   | `RIDES` | `LIVE_RIDE_REGIONS` (+ `LIVE_COD_REGIONS`) | مشوار شخصي |
   | `CHAT` | `LIVE_CHAT_ENABLED` (one switch for all regions) | المحادثة في الطلبات الحقيقية |
   | `SHOP_PICKUP` | `LIVE_COD_REGIONS` with its money rules (+ `SHOP_ORDERS` on) | استلام من المحل |
   | `PHARMACY_CHAT` | `LIVE_CHAT_ENABLED` (+ `CHAT` not switched off) | محادثة الصيدليات من غير طلب (PHARMACY_CHAT.md); closed until a super admin opens it, like `SHOP_PICKUP` |
   | `SHOP_CHAT` | `LIVE_CHAT_ENABLED` (+ `CHAT` not switched off) | محادثة المحلات قبل الطلب (SHOP_CHAT.md); closed until a super admin opens it, like `SHOP_PICKUP` |
   | `CLINICS` | `CLINICS_ENABLED` (one switch for all regions) | الدكاترة والعيادات (CLINICS.md); closed until a super admin opens it, like `SHOP_PICKUP` |
   | `PHARMACY_INVOICES` | `PHARMACY_INVOICES_ENABLED` with `LIVE_CHAT_ENABLED` and `LIVE_COD_REGIONS` (+ `PHARMACY_CHAT`, `CHAT` and `SHOP_ORDERS` on) | فواتير الصيدليات (PHARMACY_INVOICES.md); closed until a super admin opens it, and not for real people before the legal and pharmacist review |

   Nothing in the portal can open a service its setting keeps closed. With `LIVE_RIDE_REGIONS` empty, rides stay closed in every region whatever the portal says.
2. **Staff switch (inner gate).** Inside that, a **super admin** can switch one service off in one region, and back on, from `/rollout`, with a reason. Admins see their own regions read-only. The switch is a `RegionServiceSwitch` row (`enabled`, `reason`, `version`, who and when); no row means "not switched off" — except `SHOP_PICKUP` (SHOP_PICKUP.md), `PHARMACY_CHAT`, `SHOP_CHAT` and `PHARMACY_INVOICES`, which are **closed until a super admin switches them on** for a region (capability flags default off). Each change must name the version it replaces (a stale screen gets 409) and writes a `REGION_SERVICE_SET` audit row with the reason, shown in the audit explorer and the overview change log.

## What switching off does

It stops **new** business in that region, exactly as removing the region from the setting would, and nothing else:

| Service | Refused while off (503, same message as a closed setting) | Still works |
|---|---|---|
| Shop orders | `GET /live/regions/:id/status` says `liveCashOnDelivery: false` (the app shows the sandbox cart as when the region is not live); `POST /live/orders` | Orders already placed: shop steps, dispatch, payment, delivery, cancellation, returns |
| Order anything | status `available: false`, `POST /anything/quotes`, confirming a quote | Open requests |
| Parcels | `GET /parcels/availability` `available: false` (the app shows "not available yet"), quotes, new parcels | Open parcels |
| Rides | status `personalRide: false`, fare quotes, new rides | Rides already asked for or under way |
| Chat | sending and reading chat on real orders of the region (503 "Chat is not enabled"); `chatAvailable: false` in the order, parcel and ride views | Staff inbox and chat reports, so moderation goes on |

The page also explains other reasons a service is closed: the region is not in the setting (`NOT_IN_SERVER_SETTINGS`), it is but a money rule is missing (`SERVER_RULES_MISSING`), the region itself is inactive (`REGION_INACTIVE`), its own switch here is off (`STAFF_SWITCH`), the service it works inside is switched off (`PARENT_CLOSED`: shop orders for `SHOP_PICKUP`, `CHAT` for `PHARMACY_CHAT` and `SHOP_CHAT`), or new orders are paused from `/regions` (`REGION_PAUSED`, all services except chat). When more than one is true, the page names the first in this order, which is the one to deal with first.

The pause button on `/regions` reads the same answer (`GET admin/rollout`). It is offered while the server settings open any service that a pause stops, and always when the region is paused, so a pause can be lifted while shop orders are switched off. Its badge says «شغالة» only while at least one of those services really takes new orders.

## Without a restart

Every API instance reads the switches through one shared helper (`assertSwitchedOn`, `switchedOff`) with a cache of at most 5 seconds. The instance that saved the change forgets its cache at once; other instances follow within 5 seconds. The helper is called right after each server-setting check at the entry points listed above.

## Rollback

Drop the four tables and the two enum types of migration `20261212500000_region_rollout_funnel` after removing the code; no other table refers to them. Removing all `RegionServiceSwitch` rows reopens every service to its server setting.
