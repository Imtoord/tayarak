# Stop new orders in a region

## First: pause new real orders from the portal (preferred)

`/regions` → the region → **وقّف الطلبات الجديدة**, with the reason. New real cash-on-delivery orders in that region are refused at once (`503`); orders already placed continue through pickup, delivery, cancellation and return. It is recorded in `AuditLog` (`LIVE_REGION_PAUSED`), and **رجّع الطلبات الجديدة** resumes them. Any administrator of the region can do it.

## Stronger: switch the region off

The API refuses new carts and orders in a region whose `isActive` is false (`commerce/cart.ts`, `commerce/orders.ts`). Orders already placed continue, so that goods and cash already in motion are completed or returned through the normal flows.

```sh
$compose exec -T postgres psql -U tayarak_admin -d tayarak -c "UPDATE \"Region\" SET \"isActive\" = false WHERE slug = '<region slug>'"
```

To re-enable, set it back to `true`. Write it down in the incident log, because this change is not in `AuditLog`.

For real cash-on-delivery, also remove the region from `LIVE_COD_REGIONS` in `deploy/.env.prod` and restart the API (`docker compose ... up -d api worker`). Every live cash-on-delivery route for that region then answers 503 (`cod/live-cod.ts`), including the next steps of orders already open: decide first how staff will finish or cancel those orders.
