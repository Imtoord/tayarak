-- Owned synthetic Rider statement only. No customer ACK/completion/money effect.
BEGIN;
CREATE TABLE "SandboxDeliveryDeclaration" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "protocolVersion" INTEGER NOT NULL DEFAULT 1,
 "version" INTEGER NOT NULL,
 "kind" TEXT NOT NULL,
 "orderId" TEXT NOT NULL REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "customerId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderId" TEXT NOT NULL REFERENCES "Rider"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderUserId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "assignmentId" TEXT NOT NULL REFERENCES "DispatchAssignment"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "assignmentAcceptedAt" TIMESTAMPTZ(3) NOT NULL,
 "routeId" TEXT NOT NULL REFERENCES "DispatchRoute"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "orderVersion" INTEGER NOT NULL,
 "routeVersion" INTEGER NOT NULL,
 "riderOperationVersion" INTEGER NOT NULL,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorRole" TEXT NOT NULL,
 "pickups" JSONB NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_delivery_declaration_shape CHECK (
  char_length(id) BETWEEN 1 AND 128 AND btrim(id)=id AND "protocolVersion"=1 AND version=1
  AND kind='RIDER_DELIVERY_DECLARED' AND "actorRole"='RIDER' AND "actorId"="riderUserId" AND "actorId"<>"customerId"
  AND "orderVersion">=0 AND "routeVersion">=0 AND "riderOperationVersion">=0 AND jsonb_typeof(pickups)='array')
);
CREATE UNIQUE INDEX "SandboxDeliveryDeclaration_orderId_version_key" ON "SandboxDeliveryDeclaration"("orderId",version);
CREATE INDEX "SandboxDeliveryDeclaration_riderId_occurredAt_id_idx" ON "SandboxDeliveryDeclaration"("riderId","occurredAt",id);
CREATE FUNCTION sandbox_delivery_declaration_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Sandbox delivery declarations are append only'; END; $$;
CREATE TRIGGER sandbox_delivery_declaration_immutable BEFORE UPDATE OR DELETE ON "SandboxDeliveryDeclaration" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_declaration_immutable();
CREATE TRIGGER sandbox_bulk_truncate_guard BEFORE TRUNCATE ON "SandboxDeliveryDeclaration" FOR EACH STATEMENT EXECUTE FUNCTION sandbox_bulk_truncate_guard();
CREATE FUNCTION sandbox_delivery_declaration_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snap record; coverage jsonb; vendor_count bigint; ack_count bigint; latest_ack timestamptz;
BEGIN
 IF NOT sandbox_custody_owned_schema() OR NEW."createdTransactionId"<>txid_current()
 OR NEW."occurredAt" IS DISTINCT FROM transaction_timestamp()::timestamptz(3)
 THEN RAISE EXCEPTION 'Owned transaction-stamped synthetic delivery declaration required'; END IF;
 PERFORM id FROM "Order" WHERE id=NEW."orderId" FOR UPDATE;
 PERFORM sandbox_order_finance_fences(ARRAY[NEW."orderId"]);
 PERFORM id FROM "VendorOrder" WHERE "orderId"=NEW."orderId" ORDER BY id FOR UPDATE;
 PERFORM id FROM "Rider" WHERE id=NEW."riderId" FOR UPDATE;
 PERFORM id FROM "User" WHERE id IN (NEW."actorId",NEW."customerId",NEW."riderUserId") ORDER BY id FOR SHARE;
 SELECT o.id,rt.plan INTO snap FROM "Order" o JOIN "DeliveryQuote" q ON q.id=o."quoteId"
 JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId"
 JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" u ON u.id=r."userId" JOIN "Region" region ON region.id=o."regionId"
 WHERE o.id=NEW."orderId" AND o."customerId"=NEW."customerId" AND o."isSandbox" AND o.currency='EGP'
 AND q."isMock" AND q."customerId"=o."customerId" AND q."regionId"=o."regionId"
 AND o.status='OUT_FOR_DELIVERY' AND o.version=NEW."orderVersion" AND region."isActive"
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND a.id=NEW."assignmentId" AND a.active AND a."acceptedAt"=NEW."assignmentAcceptedAt"
 AND rt.id=NEW."routeId" AND rt.version=NEW."routeVersion" AND NOT rt."isFrozen"
 AND r.id=NEW."riderId" AND r."regionId"=o."regionId" AND r."vehicleType"=o."chosenVehicleType"
 AND r.status IN ('ACTIVE','INACTIVE') AND r."operationVersion"=NEW."riderOperationVersion"
 AND u.id=NEW."riderUserId" AND u.id=NEW."actorId" AND u.role='RIDER' AND u."isActive" AND u.id<>o."customerId"
 AND rt.plan->'stops'->0->>'kind'='DROPOFF' AND rt.plan->'stops'->0->>'orderId'=o.id
 AND rt.plan->'stops'->0->>'key'=o.id AND rt.plan->'stops'->0->>'vendorOrderId' IS NULL
 AND (rt.plan->'stops'->0->>'lat')::numeric=o."destinationLat" AND (rt.plan->'stops'->0->>'lng')::numeric=o."destinationLng"
 AND EXISTS(SELECT 1 FROM "DispatchJob" job JOIN "DispatchEvent" e ON e."jobId"=job.id WHERE job."orderId"=o.id
  AND e.action='RIDER_ACCEPTED_ASSIGNMENT' AND e."actorId"=u.id AND e.detail->>'riderId'=r.id AND e.detail->>'routeId'=rt.id AND e."createdAt">=a."acceptedAt");
 IF NOT FOUND THEN RAISE EXCEPTION 'Current original Rider and next complete native dropoff required'; END IF;
 SELECT count(*) INTO vendor_count FROM "VendorOrder" WHERE "orderId"=NEW."orderId";
 IF vendor_count=0 OR EXISTS(SELECT 1 FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId"
 JOIN "Vendor" merchant ON merchant.id=b."vendorId" JOIN "Order" o ON o.id=v."orderId"
 WHERE o.id=NEW."orderId" AND (v.status<>'PICKED_UP' OR b."regionId"<>o."regionId" OR merchant.category='PHARMACY'))
 THEN RAISE EXCEPTION 'Every exact native master branch must be picked up'; END IF;
 SELECT count(*),max(e."occurredAt"),jsonb_agg(jsonb_build_object('vendorOrderId',v.id,'acknowledgementId',e.id,
  'acknowledgedAt',to_char(e."occurredAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY v.id)
 INTO ack_count,latest_ack,coverage FROM "VendorOrder" v JOIN "SandboxCustodyEvent" e ON e."vendorOrderId"=v.id
 JOIN "SandboxCustodyEvent" d ON d.id=e."declarationId"
 WHERE v."orderId"=NEW."orderId" AND e."protocolVersion"=1 AND e.version=2 AND e.kind='RIDER_ACKNOWLEDGED'
 AND e."actorRole"='RIDER' AND e."actorId"=NEW."actorId" AND e."orderId"=NEW."orderId" AND e."merchantBranchId"=v."branchId"
 AND e."riderId"=NEW."riderId" AND e."riderUserId"=NEW."riderUserId" AND e."assignmentId"=NEW."assignmentId"
 AND e."assignmentAcceptedAt"=NEW."assignmentAcceptedAt" AND e."routeId"=NEW."routeId"
 AND d."protocolVersion"=1 AND d.version=1 AND d.kind='MERCHANT_DECLARED' AND d."actorRole"='MERCHANT' AND d."actorId"<>e."actorId"
 AND d."orderId"=e."orderId" AND d."vendorOrderId"=e."vendorOrderId" AND d."merchantBranchId"=e."merchantBranchId"
 AND d."riderId"=e."riderId" AND d."riderUserId"=e."riderUserId" AND d."assignmentId"=e."assignmentId"
 AND d."assignmentAcceptedAt"=e."assignmentAcceptedAt" AND d."routeId"=e."routeId" AND e."occurredAt">=d."occurredAt";
 IF ack_count<>vendor_count OR NEW.pickups IS DISTINCT FROM coverage OR NEW."occurredAt"<latest_ack
 THEN RAISE EXCEPTION 'Complete exact independent native pickup ACK coverage required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=NEW."orderId"
 AND (sandbox_finance_review_reason(i.id) IS NOT NULL OR EXISTS(SELECT 1 FROM "SandboxFundingInstruction" h
 JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id WHERE h."intentId"=i.id
 AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR
  (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))))
 THEN RAISE EXCEPTION 'Current native financial review holds prevent delivery declaration'; END IF;
 -- Technical MVCC fences only: no status/route/fee/commission/stock transition.
 UPDATE "Order" SET version=version+1,"updatedAt"=transaction_timestamp() WHERE id=NEW."orderId";
 UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=NEW."riderId";
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_delivery_declaration_guard BEFORE INSERT ON "SandboxDeliveryDeclaration" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_declaration_guard();
CREATE FUNCTION sandbox_delivery_declaration_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('delivery-declaration:'||NEW.id,NEW."actorId",'SANDBOX_RIDER_DELIVERY_DECLARED','SandboxDeliveryDeclaration',NEW.id,
  jsonb_build_object('orderId',NEW."orderId",'riderId',NEW."riderId",'assignmentId',NEW."assignmentId",'version',NEW.version));
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_delivery_declaration_audit AFTER INSERT ON "SandboxDeliveryDeclaration" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_declaration_audit();
COMMIT;
