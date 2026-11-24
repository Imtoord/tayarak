-- Use the same trusted transaction clock for future atomic pickup master metadata.
-- No existing custody/audit/history rows are rewritten; applied32 remains unchanged.
CREATE OR REPLACE FUNCTION sandbox_pickup_ack_effects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "VendorOrder" SET status='PICKED_UP',version=version+1 WHERE id=NEW."vendorOrderId" AND status='READY' AND version=NEW."vendorOrderVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Pickup vendor snapshot changed'; END IF;
 UPDATE "Order" SET status=CASE WHEN EXISTS(SELECT 1 FROM "VendorOrder" WHERE "orderId"=NEW."orderId" AND status<>'PICKED_UP') THEN 'PICKING_UP'::"OrderStatus" ELSE 'OUT_FOR_DELIVERY'::"OrderStatus" END,version=version+1,"updatedAt"=transaction_timestamp() WHERE id=NEW."orderId";
 UPDATE "DispatchRoute" SET plan=NEW."routeAfter",version=version+1,"updatedAt"=transaction_timestamp() WHERE id=NEW."routeId" AND version=NEW."routeVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Pickup route snapshot changed'; END IF;
 UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=NEW."riderId" AND "operationVersion"=NEW."riderOperationVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Pickup Rider snapshot changed'; END IF;
 RETURN NEW;
END; $$;
