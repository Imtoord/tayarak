-- Independent original-customer statement only; no route/completion/money effect.
BEGIN;
CREATE TABLE "SandboxDeliveryAcknowledgement" (
 id TEXT NOT NULL PRIMARY KEY,
 "protocolVersion" INTEGER NOT NULL DEFAULT 1,
 version INTEGER NOT NULL,
 kind TEXT NOT NULL,
 "declarationId" TEXT NOT NULL REFERENCES "SandboxDeliveryDeclaration"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "orderId" TEXT NOT NULL REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorRole" TEXT NOT NULL,
 "orderVersion" INTEGER NOT NULL,
 "routeVersion" INTEGER NOT NULL,
 "riderOperationVersion" INTEGER NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_delivery_ack_shape CHECK (char_length(id) BETWEEN 1 AND 128 AND btrim(id)=id
  AND "protocolVersion"=1 AND version=2 AND kind='CUSTOMER_DELIVERY_ACKNOWLEDGED' AND "actorRole"='CUSTOMER'
  AND "orderVersion">=0 AND "routeVersion">=0 AND "riderOperationVersion">=0)
);
CREATE UNIQUE INDEX "SandboxDeliveryAcknowledgement_declarationId_key" ON "SandboxDeliveryAcknowledgement"("declarationId");
CREATE INDEX "SandboxDeliveryAcknowledgement_orderId_occurredAt_id_idx" ON "SandboxDeliveryAcknowledgement"("orderId","occurredAt",id);
CREATE FUNCTION sandbox_delivery_ack_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Sandbox delivery acknowledgements are append only'; END; $$;
CREATE TRIGGER sandbox_delivery_ack_immutable BEFORE UPDATE OR DELETE ON "SandboxDeliveryAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_ack_immutable();
CREATE TRIGGER sandbox_bulk_truncate_guard BEFORE TRUNCATE ON "SandboxDeliveryAcknowledgement" FOR EACH STATEMENT EXECUTE FUNCTION sandbox_bulk_truncate_guard();
CREATE TRIGGER a_sandbox_delivery_target_scope BEFORE INSERT ON "SandboxDeliveryAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_target_scope_guard();
CREATE FUNCTION sandbox_delivery_ack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d record; snap record; coverage jsonb; vendor_count bigint; ack_count bigint;
BEGIN
 IF NEW."createdTransactionId"<>txid_current() OR NEW."occurredAt" IS DISTINCT FROM transaction_timestamp()::timestamptz(3)
 THEN RAISE EXCEPTION 'Owned transaction-stamped independent customer delivery acknowledgement required'; END IF;
 PERFORM id FROM "Order" WHERE id=NEW."orderId" FOR UPDATE;
 PERFORM sandbox_order_finance_fences(ARRAY[NEW."orderId"]);
 PERFORM id FROM "VendorOrder" WHERE "orderId"=NEW."orderId" ORDER BY id FOR UPDATE;
 SELECT * INTO d FROM "SandboxDeliveryDeclaration" WHERE id=NEW."declarationId" AND "orderId"=NEW."orderId";
 IF NOT FOUND OR d.version<>1 OR d.kind<>'RIDER_DELIVERY_DECLARED' OR d."customerId"<>NEW."actorId" OR d."actorId"=NEW."actorId"
 OR NEW."occurredAt"<d."occurredAt" THEN RAISE EXCEPTION 'Exact original independent customer and Rider declaration required'; END IF;
 PERFORM id FROM "Rider" WHERE id=d."riderId" FOR UPDATE;
 PERFORM id FROM "User" WHERE id IN (NEW."actorId",d."riderUserId") ORDER BY id FOR SHARE;
 SELECT o.id INTO snap FROM "Order" o JOIN "DeliveryQuote" q ON q.id=o."quoteId"
 JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId"
 JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" ru ON ru.id=r."userId" JOIN "User" cu ON cu.id=o."customerId"
 JOIN "Region" region ON region.id=o."regionId"
 WHERE o.id=d."orderId" AND o."customerId"=d."customerId" AND o."isSandbox" AND o.currency='EGP'
 AND q."isMock" AND q."customerId"=o."customerId" AND q."regionId"=o."regionId" AND region."isActive"
 AND o.status='OUT_FOR_DELIVERY' AND o.version=NEW."orderVersion" AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND a.id=d."assignmentId" AND a.active AND a."acceptedAt"=d."assignmentAcceptedAt"
 AND rt.id=d."routeId" AND rt.version=NEW."routeVersion" AND NOT rt."isFrozen"
 AND r.id=d."riderId" AND ru.id=d."riderUserId" AND r."regionId"=o."regionId" AND r."vehicleType"=o."chosenVehicleType"
 AND r.status IN ('ACTIVE','INACTIVE') AND r."operationVersion"=NEW."riderOperationVersion"
 AND ru.role='RIDER' AND ru."isActive" AND cu.id=NEW."actorId" AND cu.role='CUSTOMER' AND cu."isActive" AND cu.id<>ru.id
 AND rt.plan->'stops'->0->>'kind'='DROPOFF' AND rt.plan->'stops'->0->>'orderId'=o.id AND rt.plan->'stops'->0->>'key'=o.id
 AND rt.plan->'stops'->0->>'vendorOrderId' IS NULL AND (rt.plan->'stops'->0->>'lat')::numeric=o."destinationLat"
 AND (rt.plan->'stops'->0->>'lng')::numeric=o."destinationLng"
 AND EXISTS(SELECT 1 FROM "DispatchJob" job JOIN "DispatchEvent" accepted ON accepted."jobId"=job.id WHERE job."orderId"=o.id
  AND accepted.action='RIDER_ACCEPTED_ASSIGNMENT' AND accepted."actorId"=ru.id AND accepted.detail->>'riderId'=r.id
  AND accepted.detail->>'routeId'=rt.id AND accepted."createdAt">=a."acceptedAt");
 IF NOT FOUND THEN RAISE EXCEPTION 'Current original customer and complete next native dropoff required'; END IF;
 SELECT count(*) INTO vendor_count FROM "VendorOrder" WHERE "orderId"=d."orderId";
 IF vendor_count=0 OR EXISTS(SELECT 1 FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId"
 JOIN "Vendor" merchant ON merchant.id=b."vendorId" JOIN "Order" o ON o.id=v."orderId"
 WHERE o.id=d."orderId" AND (v.status<>'PICKED_UP' OR b."regionId"<>o."regionId" OR merchant.category='PHARMACY'))
 THEN RAISE EXCEPTION 'Every original master branch pickup is required'; END IF;
 SELECT count(*),jsonb_agg(jsonb_build_object('vendorOrderId',v.id,'acknowledgementId',e.id,
 'acknowledgedAt',to_char(e."occurredAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY v.id)
 INTO ack_count,coverage FROM "VendorOrder" v JOIN "SandboxCustodyEvent" e ON e."vendorOrderId"=v.id
 WHERE v."orderId"=d."orderId" AND e.version=2 AND e.kind='RIDER_ACKNOWLEDGED' AND e."protocolVersion"=1
 AND e."actorId"=d."riderUserId" AND e."actorRole"='RIDER' AND e."orderId"=d."orderId" AND e."merchantBranchId"=v."branchId"
 AND e."riderId"=d."riderId" AND e."riderUserId"=d."riderUserId" AND e."assignmentId"=d."assignmentId"
 AND e."assignmentAcceptedAt"=d."assignmentAcceptedAt" AND e."routeId"=d."routeId";
 IF ack_count<>vendor_count OR coverage IS DISTINCT FROM d.pickups THEN RAISE EXCEPTION 'Exact retained complete declaration pickup coverage required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=d."orderId"
 AND (sandbox_finance_review_reason(i.id) IS NOT NULL OR EXISTS(SELECT 1 FROM "SandboxFundingInstruction" h
 JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id WHERE h."intentId"=i.id
 AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR
 (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))))
 THEN RAISE EXCEPTION 'Current financial review holds prevent delivery acknowledgement'; END IF;
 UPDATE "Order" SET version=version+1,"updatedAt"=transaction_timestamp() WHERE id=d."orderId";
 UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=d."riderId";
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_delivery_ack_guard BEFORE INSERT ON "SandboxDeliveryAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_ack_guard();
CREATE FUNCTION sandbox_delivery_ack_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('delivery-ack:'||NEW.id,NEW."actorId",'SANDBOX_CUSTOMER_DELIVERY_ACKNOWLEDGED','SandboxDeliveryAcknowledgement',NEW.id,
 jsonb_build_object('orderId',NEW."orderId",'declarationId',NEW."declarationId",'version',NEW.version));RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_delivery_ack_audit AFTER INSERT ON "SandboxDeliveryAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_ack_audit();
COMMIT;
