-- CreateTable
CREATE TABLE "SandboxCustodyEvent" (
    "id" TEXT NOT NULL,
    "protocolVersion" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "vendorOrderId" TEXT NOT NULL,
    "merchantBranchId" TEXT NOT NULL,
    "riderId" TEXT NOT NULL,
    "riderUserId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "assignmentAcceptedAt" TIMESTAMPTZ(3) NOT NULL,
    "routeId" TEXT NOT NULL,
    "routeVersion" INTEGER NOT NULL,
    "vendorOrderVersion" INTEGER NOT NULL,
    "intentId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "declarationId" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),

    CONSTRAINT "SandboxCustodyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SandboxCustodyEvent_declarationId_key" ON "SandboxCustodyEvent"("declarationId");

-- CreateIndex
CREATE INDEX "SandboxCustodyEvent_orderId_occurredAt_id_idx" ON "SandboxCustodyEvent"("orderId", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "SandboxCustodyEvent_riderId_occurredAt_id_idx" ON "SandboxCustodyEvent"("riderId", "occurredAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SandboxCustodyEvent_vendorOrderId_version_key" ON "SandboxCustodyEvent"("vendorOrderId", "version");

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_vendorOrderId_fkey" FOREIGN KEY ("vendorOrderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_merchantBranchId_fkey" FOREIGN KEY ("merchantBranchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_riderUserId_fkey" FOREIGN KEY ("riderUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "DispatchAssignment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "DispatchRoute"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "SandboxFundingIntent"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT "SandboxCustodyEvent_declarationId_fkey" FOREIGN KEY ("declarationId") REFERENCES "SandboxCustodyEvent"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- This storage increment records a merchant declaration only. It is not a
-- physical pickup, and acknowledgement is deliberately rejected until the
-- independent Rider and safe remaining-route workflow is separately reviewed.
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT sandbox_custody_initial_declaration_check
 CHECK (char_length(id) BETWEEN 1 AND 128 AND btrim(id)=id AND "protocolVersion"=1 AND version=1 AND kind='MERCHANT_DECLARED' AND "actorRole"='MERCHANT' AND "declarationId" IS NULL AND "routeVersion">=0 AND "vendorOrderVersion">=0);
CREATE FUNCTION sandbox_custody_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Sandbox custody history is append only'; END; $$;
CREATE TRIGGER sandbox_custody_immutable BEFORE UPDATE OR DELETE ON "SandboxCustodyEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_immutable();
CREATE FUNCTION sandbox_custody_owned_schema() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT right(current_database(),5)='_test'
 AND current_schema() ~ '^tayarak_finance_demo_[a-f0-9]{24}$'
 AND EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=current_schema()
  AND obj_description(oid,'pg_namespace') ~ '^tayarak-owned-finance-lab:[a-f0-9]{64}$');
$$;
CREATE FUNCTION sandbox_custody_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snap record; paid bigint; collected bigint;
BEGIN
 IF NOT sandbox_custody_owned_schema() OR NEW."protocolVersion"<>1 OR NEW.version<>1 OR NEW.kind<>'MERCHANT_DECLARED'
 OR NEW."actorRole"<>'MERCHANT' OR NEW."declarationId" IS NOT NULL OR NEW."createdTransactionId"<>txid_current()
 OR NEW."occurredAt" IS DISTINCT FROM transaction_timestamp()::timestamptz(3)
 THEN RAISE EXCEPTION 'Owned synthetic merchant declaration required; Rider acknowledgement disabled'; END IF;
 -- Existing financial lock also touches the mixed-isolation monotonic fence.
 -- Assignment/route guards lock the same Order and intent before checking facts.
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 PERFORM id FROM "VendorOrder" WHERE id=NEW."vendorOrderId" FOR UPDATE;
 PERFORM id FROM "Rider" WHERE id=NEW."riderId" FOR UPDATE;
 PERFORM id FROM "User" WHERE id IN (NEW."actorId",NEW."riderUserId") ORDER BY id FOR SHARE;
 PERFORM "branchId" FROM "BranchMembership" WHERE "userId"=NEW."actorId" AND "branchId"=NEW."merchantBranchId" FOR SHARE;
 SELECT i.mode,i."expectedPiasters" AS goods,rt.plan,a."acceptedAt" AS accepted_at
 INTO snap FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId"
 JOIN "Region" region ON region.id=o."regionId"
 JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
 JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id
 JOIN "SandboxFundingConsent" c ON c."intentId"=i.id
 JOIN "DeliveryQuote" q ON q.id=o."quoteId"
 JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId"
 JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" ru ON ru.id=r."userId"
 JOIN "User" actor ON actor.id=NEW."actorId"
 WHERE o.id=NEW."orderId" AND v.id=NEW."vendorOrderId" AND b.id=NEW."merchantBranchId" AND i.id=NEW."intentId"
 AND a.id=NEW."assignmentId" AND rt.id=NEW."routeId" AND r.id=NEW."riderId" AND ru.id=NEW."riderUserId"
 AND o."isSandbox" AND q."isMock" AND q."customerId"=o."customerId" AND q."regionId"=o."regionId"
 AND o.currency='EGP' AND i.currency='EGP' AND i."isSandbox" AND i."expectedPiasters"=v."itemTotalPiasters"
 AND o.status IN ('CONFIRMED','PICKING_UP') AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND v.status='READY' AND v.version=NEW."vendorOrderVersion" AND b."isActive" AND merchant."isActive" AND merchant.category<>'PHARMACY'
 AND region."isActive" AND b."regionId"=o."regionId" AND r."regionId"=o."regionId"
 AND a.active AND a."acceptedAt"=NEW."assignmentAcceptedAt" AND rt.version=NEW."routeVersion" AND NOT rt."isFrozen"
 AND r.status IN ('ACTIVE','INACTIVE') AND r."vehicleType"=o."chosenVehicleType" AND ru.role='RIDER' AND ru."isActive"
 AND actor.role='MERCHANT' AND actor."isActive" AND actor.id<>ru.id
 AND EXISTS(SELECT 1 FROM "BranchMembership" WHERE "userId"=actor.id AND "branchId"=b.id)
 AND c."customerId"=o."customerId" AND c."merchantBranchId"=b.id AND c."termsVersion"='SANDBOX_GOODS_V1'
 AND c.rail=CASE i.mode WHEN 'RIDER_COD' THEN 'CASH_ON_DELIVERY' WHEN 'CUSTOMER_DIRECT' THEN 'SANDBOX_MANUAL' WHEN 'PLATFORM_MERCHANT' THEN 'SANDBOX_PSP' WHEN 'PLATFORM_RIDER' THEN 'SANDBOX_PSP' END
 AND EXISTS(SELECT 1 FROM "DispatchJob" job JOIN "DispatchEvent" e ON e."jobId"=job.id
  WHERE job."orderId"=o.id AND e.action='RIDER_ACCEPTED_ASSIGNMENT' AND e."actorId"=ru.id
  AND e.detail->>'riderId'=r.id AND e.detail->>'routeId'=rt.id AND e."createdAt">=a."acceptedAt")
 AND rt.plan->'stops'->0->>'kind'='PICKUP' AND rt.plan->'stops'->0->>'orderId'=o.id
 AND rt.plan->'stops'->0->>'vendorOrderId'=v.id
 AND (rt.plan->'stops'->0->>'lat')::numeric=b.latitude AND (rt.plan->'stops'->0->>'lng')::numeric=b.longitude;
 IF NOT FOUND OR NEW."occurredAt"<snap.accepted_at THEN RAISE EXCEPTION 'Current scoped consent, accepted assignment and next ready pickup required'; END IF;
 IF sandbox_finance_review_reason(NEW."intentId") IS NOT NULL OR EXISTS(
  SELECT 1 FROM "SandboxFundingInstruction" h JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id
  WHERE h."intentId"=NEW."intentId" AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED')
   OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))
 THEN RAISE EXCEPTION 'Canonical funding review hold prevents declaration'; END IF;
 SELECT COALESCE(sum(t."amountPiasters"),0)::bigint INTO paid FROM "SandboxFundingTransfer" t
 LEFT JOIN "SandboxFundingConfirmation" confirmation ON confirmation."transferId"=t.id
 LEFT JOIN "SandboxFundingClaim" claim ON claim.id=confirmation."claimId"
 LEFT JOIN "SandboxFundingOutgoingReceipt" outgoing ON outgoing."transferId"=t.id
 WHERE t."intentId"=NEW."intentId" AND t.flow=CASE snap.mode WHEN 'RIDER_COD' THEN 'RIDER_TO_MERCHANT' WHEN 'PLATFORM_RIDER' THEN 'RIDER_TO_MERCHANT' WHEN 'CUSTOMER_DIRECT' THEN 'CUSTOMER_TO_MERCHANT' WHEN 'PLATFORM_MERCHANT' THEN 'PLATFORM_TO_MERCHANT' END
 AND ((t.flow='RIDER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL AND claim."riderId"=NEW."riderId")
  OR (t.flow='CUSTOMER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL)
  OR (t.flow='PLATFORM_TO_MERCHANT' AND outgoing."transferId" IS NOT NULL));
 IF paid<>snap.goods THEN RAISE EXCEPTION 'Exact canonical merchant principal required'; END IF;
 IF snap.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') THEN
  SELECT COALESCE(sum(t."amountPiasters"),0)::bigint INTO collected FROM "SandboxFundingTransfer" t
  JOIN "SandboxFundingConfirmation" c ON c."transferId"=t.id WHERE t."intentId"=NEW."intentId" AND t.flow='CUSTOMER_TO_PLATFORM';
  IF collected<snap.goods THEN RAISE EXCEPTION 'Canonical platform funding required'; END IF;
 END IF;
 -- Technical snapshot writes force stale SERIALIZABLE identity/state writers
 -- to retry. Neither status, goods, fees, stock nor money is changed.
 UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=NEW."riderId";
 UPDATE "VendorOrder" SET version=version+1 WHERE id=NEW."vendorOrderId";
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_event_guard BEFORE INSERT ON "SandboxCustodyEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_event_guard();
CREATE FUNCTION sandbox_custody_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('custody:'||NEW.id,NEW."actorId",'SANDBOX_CUSTODY_DECLARED','SandboxCustodyEvent',NEW.id,
 jsonb_build_object('orderId',NEW."orderId",'vendorOrderId',NEW."vendorOrderId",'riderId',NEW."riderId",'assignmentId',NEW."assignmentId",'version',NEW.version));
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_audit AFTER INSERT ON "SandboxCustodyEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_audit();
-- Retain the existing ordered financial fences and all Rider-advance guards,
-- adding declaration-bound identity protection for every funding direction.
CREATE OR REPLACE FUNCTION sandbox_funded_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  PERFORM id FROM "Order" WHERE id=OLD."orderId" FOR UPDATE;
  PERFORM sandbox_order_finance_fences(ARRAY[OLD."orderId"]);
 ELSE
  PERFORM id FROM "Order" WHERE id IN (OLD."orderId",NEW."orderId") ORDER BY id FOR UPDATE;
  PERFORM sandbox_order_finance_fences(ARRAY[OLD."orderId",NEW."orderId"]);
 END IF;
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "assignmentId"=OLD.id) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Declared custody assignment binding requires review'; END IF;
  IF (NEW."routeId",NEW."orderId",NEW."acceptedAt") IS DISTINCT FROM (OLD."routeId",OLD."orderId",OLD."acceptedAt")
  THEN RAISE EXCEPTION 'Declared custody assignment binding requires review'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW."routeId",NEW."orderId") IS NOT DISTINCT FROM (OLD."routeId",OLD."orderId") THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t JOIN "SandboxFundingIntent" i ON i.id=t."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=OLD."orderId" AND t.flow='RIDER_TO_MERCHANT') THEN RAISE EXCEPTION 'Funded rider assignment requires custody review'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION sandbox_funded_route_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."riderId" IS DISTINCT FROM OLD."riderId" THEN
  PERFORM o.id FROM "Order" o JOIN "DispatchAssignment" a ON a."orderId"=o.id WHERE a."routeId"=OLD.id ORDER BY o.id FOR UPDATE OF o;
  PERFORM sandbox_order_finance_fences(ARRAY(SELECT "orderId" FROM "DispatchAssignment" WHERE "routeId"=OLD.id));
  IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "routeId"=OLD.id) THEN RAISE EXCEPTION 'Declared custody route owner is immutable'; END IF;
  IF EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id JOIN "SandboxFundingTransfer" t ON t."intentId"=i.id WHERE a."routeId"=OLD.id AND t.flow='RIDER_TO_MERCHANT') THEN RAISE EXCEPTION 'Funded route owner is immutable'; END IF;
 END IF;RETURN NEW;
END; $$;
CREATE FUNCTION sandbox_custody_rider_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."userId" IS DISTINCT FROM OLD."userId" AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "riderId"=OLD.id)
 THEN RAISE EXCEPTION 'Declared custody Rider user identity is immutable'; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_rider_identity_guard BEFORE UPDATE ON "Rider" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_rider_identity_guard();
CREATE FUNCTION sandbox_custody_vendor_binding_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW."orderId",NEW."branchId",NEW."itemTotalPiasters") IS DISTINCT FROM (OLD."orderId",OLD."branchId",OLD."itemTotalPiasters")
 AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=OLD.id)
 THEN RAISE EXCEPTION 'Declared custody vendor binding is immutable'; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_vendor_binding_guard BEFORE UPDATE ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_vendor_binding_guard();
