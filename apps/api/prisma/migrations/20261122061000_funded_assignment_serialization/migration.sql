CREATE OR REPLACE FUNCTION sandbox_funded_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN PERFORM id FROM "Order" WHERE id=OLD."orderId" FOR UPDATE;
 ELSE PERFORM id FROM "Order" WHERE id IN (OLD."orderId",NEW."orderId") ORDER BY id FOR UPDATE; END IF;
 IF TG_OP='UPDATE' AND (NEW."routeId",NEW."orderId") IS NOT DISTINCT FROM (OLD."routeId",OLD."orderId") THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t JOIN "SandboxFundingIntent" i ON i.id=t."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=OLD."orderId" AND t.flow='RIDER_TO_MERCHANT') THEN RAISE EXCEPTION 'Funded rider assignment requires custody review'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION sandbox_funded_route_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."riderId" IS DISTINCT FROM OLD."riderId" THEN
  PERFORM o.id FROM "Order" o JOIN "DispatchAssignment" a ON a."orderId"=o.id WHERE a."routeId"=OLD.id ORDER BY o.id FOR UPDATE OF o;
  IF EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id JOIN "SandboxFundingTransfer" t ON t."intentId"=i.id WHERE a."routeId"=OLD.id AND t.flow='RIDER_TO_MERCHANT') THEN RAISE EXCEPTION 'Funded route owner is immutable'; END IF;
 END IF; RETURN NEW;
END; $$;
