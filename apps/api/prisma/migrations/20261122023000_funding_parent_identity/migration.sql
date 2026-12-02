-- A consented financial identity must not be retargeted by editing its parent.
CREATE FUNCTION sandbox_funding_vendor_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW."branchId",NEW."orderId",NEW."itemTotalPiasters") IS DISTINCT FROM (OLD."branchId",OLD."orderId",OLD."itemTotalPiasters") AND EXISTS(SELECT 1 FROM "SandboxFundingIntent" WHERE "vendorOrderId"=OLD.id) THEN RAISE EXCEPTION 'Financial vendor identity/snapshot is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_funding_vendor_identity BEFORE UPDATE ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION sandbox_funding_vendor_identity();
CREATE FUNCTION sandbox_funding_order_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW."customerId",NEW."regionId",NEW."isSandbox") IS DISTINCT FROM (OLD."customerId",OLD."regionId",OLD."isSandbox") AND EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=OLD.id) THEN RAISE EXCEPTION 'Financial order identity is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_funding_order_identity BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION sandbox_funding_order_identity();
