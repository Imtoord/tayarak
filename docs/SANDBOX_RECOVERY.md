# Cancelled orders, returned goods and disputes (owned synthetic only)

> **Changed by `20261203001000_audit_repairs`:** returned goods count as on the vehicle until the Rider hands them over or reports them lost, even during a dispute (A8). When a shop recorded a handover that the Rider did not confirm, `process` needs `goodsWithRider: { <vendorOrderId>: true | false }` for that branch (A9); `true` opens a normal return case.

Branch `claude/d4a-returns-baseline`, built on `handoff/claude-prelaunch-completion`. Nothing here moves, refunds, charges or promises money. It records **who holds the goods and who said so**.

## The gap this closes

A customer cancellation froze the Rider's whole shared route and nothing ever released it. The cancelled master, every other customer on that route and the Rider stayed blocked permanently. There was also no path for goods a Rider had already collected, and no path for a problem reported after delivery.

## Cancellation before delivery

`POST /api/admin/recovery/cancellations/:id/process` (regional ADMIN or SUPER_ADMIN, explicit confirmation, order version, note):

1. removes only the cancelled master from the frozen route; sibling stops, order and goods are preserved byte for byte, and arrival times are recomputed;
2. cancels branches that never handed goods over. Stock returns automatically only for `PENDING`/`ACCEPTED` lines; prepared goods are recounted by the branch;
3. opens one return case for every branch already collected by the Rider;
4. unfreezes the sibling route only when the remaining load **plus the goods still being returned** fits. Otherwise it stays frozen and resumes on handover, or through `recheck-route`.

The order becomes `CANCELLED` and the request `RESOLVED` only when every return case is closed. A Rider still holding returned goods cannot be assigned a new master order.

## Return case

| From | Who | Step | To |
|---|---|---|---|
| WITH_RIDER | original Rider | handed back | AWAITING_MERCHANT |
| WITH_RIDER | original Rider | reports a problem (reason) | DISPUTED |
| AWAITING_MERCHANT | branch member | received | CLOSED_RETURNED |
| AWAITING_MERCHANT | branch member | refused (reason) | DISPUTED (cancellation) / REFUSED (after delivery) |
| AWAITING_MERCHANT (after delivery) | branch member | approved | AWAITING_GOODS, or CLOSED_ACCEPTED for a missing item |
| REFUSED, AWAITING_GOODS | original customer | disputes | DISPUTED |
| DISPUTED | regional admin, with a note | returned / not returned / accepted / retry | closed, or WITH_RIDER |

Neither the Rider nor the merchant can close the other's side. `CLOSED_NOT_RETURNED` records the loss **without deciding who bears it**; that is an owner policy decision.

## After delivery

Each region needs an explicit return policy (`PUT /api/admin/regions/:id/return-policy`). **No policy means no returns.** The customer chooses items and quantities of one branch inside the window; "changed my mind" is limited to the categories the policy lists, and pharmacy is never accepted. Delivered history is not rewritten.

## Gates

`SANDBOX_RECOVERY_ENABLED` and `SANDBOX_RECOVERY_WRITES_ENABLED` default to `false`. Both also need the existing finance sandbox gates, `NODE_ENV=test`, `ROUTES_PROVIDER=disabled` and a nonce-owned schema, so the public development and test schemas always refuse. SUPPORT is read-only. Notes are visible to their author and regional staff only. The Rider never sees goods values.

## Storage and rollback

Forward migration 40 (`20261202001000_sandbox_cancellation_recovery`) adds four append-only tables with native state-machine, scope, immutability and truncate guards. To roll back, disable the two flags. Keep the rows; never delete the history or edit the applied SQL.

## Not covered

Physical proof of condition or photos, pickup of an after-delivery return by a Rider, refunds, compensation, and liability between customer, merchant, Rider and platform.

## Mobile clients

- `packages/tayarak_api/lib/returns.dart` is the strict SDK. It refuses any payload that claims money moved, a refund was recorded or a refund was promised, and any unknown state, reason or event.
- `returns_screen.dart` holds one `ReturnsScreen` for the Rider and the customer, and `ReturnRequestScreen` for a delivered order. Every step needs an explicit confirmation. An unknown outcome keeps the same body and idempotency key and blocks other steps until it is resolved; a refusal drops the command and reloads the list. Ending the session removes private rows.
- `ui.dart` is the shared theme and components for both apps.
- A `RIDER_RETURN` notification opens the returns list for a Rider account only.
- In the owned lab, pickup and delivery scenarios now also enable in-app chat and notifications. They stay off everywhere else.
- `web/index.html` must not set `dir="rtl"`: Flutter lays out RTL itself, and the attribute moved the web accessibility layer away from the controls it describes.

Run both apps against the lab with Flutter 3.50 and `--dart-define=API_BASE_URL=http://127.0.0.1:3003/api/`, served from loopback port 3002 (customer) or 3100 (Rider).
