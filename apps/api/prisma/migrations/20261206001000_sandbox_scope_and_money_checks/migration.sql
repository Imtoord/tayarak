-- F2c: sandbox machinery stays out of real orders, and sandbox rows cannot exist outside a _test database.
-- F2d: money on orders is never negative, commission is part of the delivery fee, and an order's goods total is the
-- sum of its shops' totals. Forward-only; no applied migration is edited.

-- Only an isolated test database (its name ends in _test) may hold synthetic sandbox rows. A production database
-- cannot, whatever the API code or its login tries.
CREATE OR REPLACE FUNCTION tayarak_sandbox_database() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_database() LIKE '%\_test'
$$;

CREATE OR REPLACE FUNCTION tayarak_sandbox_row_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Order' AND NOT NEW."isSandbox" THEN RETURN NEW; END IF;
  IF NOT tayarak_sandbox_database() THEN
    RAISE EXCEPTION 'Sandbox rows are allowed only in a _test database' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER sandbox_row_database_guard BEFORE INSERT OR UPDATE OF "isSandbox" ON "Order"
  FOR EACH ROW EXECUTE FUNCTION tayarak_sandbox_row_guard();

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'Sandbox%' ORDER BY 1 LOOP
    EXECUTE format('CREATE TRIGGER sandbox_row_database_guard BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION tayarak_sandbox_row_guard()', t);
  END LOOP;
END $$;

-- The synthetic completion rule applies to synthetic orders only. Before this, no real shop order could ever become
-- DELIVERED, because only a sandbox completion row satisfied it. Every order, real or synthetic, still cannot leave
-- DELIVERED, and acknowledged synthetic pickups keep their rules (they exist only for sandbox rows).
CREATE OR REPLACE FUNCTION sandbox_ack_vendor_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status::text='DELIVERED' AND OLD.status::text<>'DELIVERED' THEN
  IF EXISTS(SELECT 1 FROM "Order" WHERE id=OLD."orderId" AND "isSandbox") AND (OLD.status::text<>'PICKED_UP' OR NEW.version<>OLD.version+1 OR NOT EXISTS(
   SELECT 1 FROM "SandboxDeliveryCompletion" c WHERE c."orderId"=OLD."orderId" AND c."createdTransactionId"=txid_current() AND c."vendorOrderIds" ? OLD.id))
  THEN RAISE EXCEPTION 'Delivered vendor state requires current audited synthetic completion'; END IF;
 ELSIF OLD.status::text='DELIVERED' AND NEW.status::text<>'DELIVERED' THEN RAISE EXCEPTION 'Completed vendor history requires audited resolution';
 END IF;
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED') THEN
  IF NEW.version<OLD.version THEN RAISE EXCEPTION 'Acknowledged pickup history requires audited resolution'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status::text<>'DELIVERED' AND NOT (OLD.status::text='READY' AND NEW.status::text='PICKED_UP')
   AND (NEW.version<>OLD.version+1 OR NOT EXISTS(SELECT 1 FROM "SandboxReturnCase" c JOIN "SandboxReturnEvent" e ON e."caseId"=c.id
    WHERE c."vendorOrderId"=OLD.id AND c.origin='CANCELLATION' AND e."createdTransactionId"=txid_current()
    AND e.version=(SELECT max(version) FROM "SandboxReturnEvent" WHERE "caseId"=c.id) AND sandbox_return_vendor_status(e.state)=NEW.status::text))
  THEN RAISE EXCEPTION 'Acknowledged pickup history requires audited resolution'; END IF;
 END IF;
 RETURN NEW;
END; $$;

-- Money columns. NOT VALID first so a database holding an old bad row still migrates; validated at once when every
-- existing row already complies (always true for a new database).
ALTER TABLE "Order" ADD CONSTRAINT "Order_money_valid" CHECK (
  "productsTotalPiasters" >= 0 AND "deliveryFeePiasters" >= 0
  AND "commissionPiasters" BETWEEN 0 AND "deliveryFeePiasters"
  AND ("commissionBpsSnapshot" IS NULL OR "commissionBpsSnapshot" BETWEEN 0 AND 10000)
  AND ("routeMeters" IS NULL OR "routeMeters" >= 0)
) NOT VALID;
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_money_valid" CHECK ("itemTotalPiasters" >= 0) NOT VALID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Order" WHERE NOT ("productsTotalPiasters" >= 0 AND "deliveryFeePiasters" >= 0
      AND "commissionPiasters" BETWEEN 0 AND "deliveryFeePiasters"
      AND ("commissionBpsSnapshot" IS NULL OR "commissionBpsSnapshot" BETWEEN 0 AND 10000) AND ("routeMeters" IS NULL OR "routeMeters" >= 0))) THEN
    ALTER TABLE "Order" VALIDATE CONSTRAINT "Order_money_valid";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "VendorOrder" WHERE "itemTotalPiasters" < 0) THEN
    ALTER TABLE "VendorOrder" VALIDATE CONSTRAINT "VendorOrder_money_valid";
  END IF;
END $$;

-- An order's goods total equals the sum of its shops' goods totals, checked when the transaction commits, so an
-- order and its shop orders can be written in any order inside one transaction. An order with no shop orders yet
-- must total 0. Deleting shop orders is not checked: the API's login cannot delete them (deploy/db/grants.sql), and
-- an administrator removing test or erroneous data deletes the order with them.
CREATE OR REPLACE FUNCTION order_products_total_assert(order_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE expected bigint; actual bigint;
BEGIN
  SELECT "productsTotalPiasters" INTO expected FROM "Order" WHERE id = order_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum("itemTotalPiasters"), 0) INTO actual FROM "VendorOrder" WHERE "orderId" = order_id;
  IF expected <> actual THEN
    RAISE EXCEPTION 'Order goods total must equal the sum of its shop orders' USING ERRCODE = '23514';
  END IF;
END; $$;

CREATE OR REPLACE FUNCTION order_products_total_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Order' THEN
    PERFORM order_products_total_assert(NEW.id);
  ELSE
    IF TG_OP = 'UPDATE' AND OLD."orderId" IS DISTINCT FROM NEW."orderId" THEN PERFORM order_products_total_assert(OLD."orderId"); END IF;
    PERFORM order_products_total_assert(NEW."orderId");
  END IF;
  RETURN NULL;
END; $$;

CREATE CONSTRAINT TRIGGER order_products_total_consistent AFTER INSERT OR UPDATE OF "productsTotalPiasters" ON "Order"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION order_products_total_check();
CREATE CONSTRAINT TRIGGER order_products_total_consistent AFTER INSERT OR UPDATE OF "itemTotalPiasters", "orderId" ON "VendorOrder"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION order_products_total_check();
