-- Seal accepted/financially bound item sets, including INSERT/DELETE phantoms.
-- A no-op VendorOrder write is a physical MVCC fence, not a business-version,
-- stock, amount, status, audit or monetary transition. Initial checkout items
-- remain legal before funding/assignment in the same creation transaction.
CREATE FUNCTION sandbox_item_set_fence(vendor_ids text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE vendor_id text;
BEGIN
 PERFORM id FROM "Order" WHERE id IN (SELECT "orderId" FROM "VendorOrder" WHERE id=ANY(vendor_ids)) ORDER BY id FOR UPDATE;
 FOR vendor_id IN SELECT id FROM "VendorOrder" WHERE id=ANY(vendor_ids) ORDER BY id LOOP
  UPDATE "VendorOrder" SET version=version WHERE id=vendor_id;
 END LOOP;
END; $$;

CREATE FUNCTION sandbox_item_set_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE vendor_id text;
BEGIN
 IF TG_OP='INSERT' THEN vendor_id=NEW."vendorOrderId"; ELSE vendor_id=OLD."vendorOrderId"; END IF;
 PERFORM sandbox_item_set_fence(ARRAY[vendor_id]);
 IF EXISTS(SELECT 1 FROM "SandboxFundingIntent" WHERE "vendorOrderId"=vendor_id)
 OR EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=vendor_id)
 OR EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "VendorOrder" v ON v."orderId"=a."orderId" WHERE v.id=vendor_id)
 THEN RAISE EXCEPTION 'Accepted or financially bound item sets are immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_item_set_guard BEFORE INSERT OR DELETE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION sandbox_item_set_guard();

-- A stale SERIALIZABLE item writer must retry when a READ COMMITTED writer
-- creates the funding/assignment seal after its snapshot. Row locks alone do
-- not create a new tuple and cannot prevent that mixed-isolation anomaly.
CREATE FUNCTION sandbox_item_set_funding_seal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_item_set_fence(ARRAY[NEW."vendorOrderId"]);
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_item_set_funding_seal BEFORE INSERT ON "SandboxFundingIntent" FOR EACH ROW EXECUTE FUNCTION sandbox_item_set_funding_seal();

CREATE FUNCTION sandbox_item_set_assignment_seal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_ids text[];
BEGIN
 IF TG_OP='INSERT' THEN order_ids=ARRAY[NEW."orderId"]; ELSE order_ids=ARRAY[OLD."orderId",NEW."orderId"]; END IF;
 PERFORM sandbox_item_set_fence(ARRAY(SELECT id FROM "VendorOrder" WHERE "orderId"=ANY(order_ids) ORDER BY id));
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_item_set_assignment_seal BEFORE INSERT OR UPDATE ON "DispatchAssignment" FOR EACH ROW EXECUTE FUNCTION sandbox_item_set_assignment_seal();
