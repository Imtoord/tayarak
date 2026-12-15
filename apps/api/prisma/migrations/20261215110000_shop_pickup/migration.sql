-- «استلام من المحل» (owner, 15 December 2026): the customer collects a one-shop order at the shop and pays the shop
-- cash there. No delivery price, no fee, no commission, no Rider and no cash ledger row. See docs/production/SHOP_PICKUP.md.

-- A per-region switch that stays closed until staff open it (unlike the other services, which are open unless closed).
ALTER TYPE "RegionService" ADD VALUE 'SHOP_PICKUP';

CREATE TYPE "OrderFulfilment" AS ENUM ('DELIVERY', 'PICKUP');
ALTER TABLE "Order" ADD COLUMN "fulfilment" "OrderFulfilment" NOT NULL DEFAULT 'DELIVERY';
-- A pickup order never carries a delivery price or anything that follows from one.
ALTER TABLE "Order" ADD CONSTRAINT "Order_pickup_valid" CHECK ("fulfilment" <> 'PICKUP' OR (
  "kind" = 'STORE' AND NOT "isSandbox" AND "quoteId" IS NULL AND "deliveryFeePiasters" = 0 AND "commissionPiasters" = 0
  AND "commissionBpsSnapshot" IS NULL AND "chosenVehicleType" IS NULL AND "scheduledFor" IS NULL));

-- When the shop marked the goods ready; the "customer did not come" clock starts from it.
ALTER TABLE "VendorOrder" ADD COLUMN "readyAt" TIMESTAMPTZ(3);

-- The database refuses what the service never writes for a pickup order: a dispatch job (no Rider is ever offered it)
-- and a cash ledger row (the shop takes the money itself; the platform records no amount).
CREATE FUNCTION shop_pickup_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."orderId" IS NOT NULL AND EXISTS (SELECT 1 FROM "Order" WHERE id = NEW."orderId" AND "fulfilment" = 'PICKUP') THEN
    RAISE EXCEPTION 'A shop pickup order has no %', CASE TG_TABLE_NAME WHEN 'DispatchJob' THEN 'dispatch' ELSE 'cash ledger rows' END USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shop_pickup_no_dispatch BEFORE INSERT OR UPDATE OF "orderId" ON "DispatchJob" FOR EACH ROW EXECUTE FUNCTION shop_pickup_guard();
CREATE TRIGGER shop_pickup_no_cash_ledger BEFORE INSERT OR UPDATE OF "orderId" ON "CashLedgerEntry" FOR EACH ROW EXECUTE FUNCTION shop_pickup_guard();
-- How an order is fulfilled is fixed when it is placed.
CREATE FUNCTION order_fulfilment_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."fulfilment" IS DISTINCT FROM OLD."fulfilment" THEN RAISE EXCEPTION 'An order''s fulfilment cannot change' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_fulfilment_fixed BEFORE UPDATE OF "fulfilment" ON "Order" FOR EACH ROW EXECUTE FUNCTION order_fulfilment_fixed();
