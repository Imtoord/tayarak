# Stop new orders in a region

The API refuses new carts and orders in a region whose `isActive` is false (`commerce/cart.ts`, `commerce/orders.ts`). Orders already placed continue, so that goods and cash already in motion are completed or returned through the normal flows.

```sh
$compose exec -T postgres psql -U tayarak_admin -d tayarak -c "UPDATE \"Region\" SET \"isActive\" = false WHERE slug = '<region slug>'"
```

To re-enable, set it back to `true`. Write it down in the incident log, because this change is not in `AuditLog`.

When real cash-on-delivery exists (phase F3), the region also has to be removed from `LIVE_COD_REGIONS`. That variable does not exist yet.
