CREATE TABLE "SandboxFundingOutgoingConflict" (
 id TEXT PRIMARY KEY,
 "observationId" TEXT NOT NULL REFERENCES "SandboxFundingOutgoingObservation"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "attemptId" TEXT NOT NULL REFERENCES "SandboxFundingExecutionAttempt"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "payloadDigest" TEXT NOT NULL UNIQUE CHECK ("payloadDigest" ~ '^[a-f0-9]{64}$'),
 provider TEXT NOT NULL CHECK (provider='TAYARAK_SIGNED_MOCK_OUTGOING_V1'),
 "attemptNonce" TEXT NOT NULL CHECK ("attemptNonce" ~ '^[a-f0-9]{64}$'),
 flow TEXT NOT NULL CHECK (flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER')),
 "amountPiasters" INTEGER NOT NULL CHECK ("amountPiasters">0),currency TEXT NOT NULL DEFAULT 'EGP' CHECK (currency='EGP'),
 "payeeKind" TEXT NOT NULL,"payeeId" TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK (outcome IN ('CONFIRMED','REJECTED_NO_FUNDS_MOVED','UNKNOWN')),
 "occurredAt" TIMESTAMPTZ(3) NOT NULL,
 "recordedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SandboxFundingOutgoingConflict_attemptId_idx" ON "SandboxFundingOutgoingConflict"("attemptId");
CREATE INDEX "SandboxFundingOutgoingConflict_observationId_idx" ON "SandboxFundingOutgoingConflict"("observationId");
CREATE TRIGGER sandbox_outgoing_conflict_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingOutgoingConflict" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_outgoing_conflict_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE incoming record; original record; region_id text;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 SELECT a.*,i."intentId",i.flow,i."amountPiasters",i.currency,i."beneficiaryKind",i."beneficiaryId",v."orderId" INTO incoming FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingIntent" f ON f.id=i."intentId" JOIN "VendorOrder" v ON v.id=f."vendorOrderId" WHERE a.id=NEW."attemptId";
 SELECT o.*,i."intentId",v."orderId" INTO original FROM "SandboxFundingOutgoingObservation" o JOIN "SandboxFundingExecutionAttempt" a ON a.id=o."attemptId" JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingIntent" f ON f.id=i."intentId" JOIN "VendorOrder" v ON v.id=f."vendorOrderId" WHERE o.id=NEW."observationId";
 IF incoming.id IS NULL OR original.id IS NULL OR NEW."payloadDigest"=original."payloadDigest" OR NEW.provider<>original.provider THEN RAISE EXCEPTION 'Different evidence for an existing outgoing event required'; END IF;
 -- A valid provider collision can affect another region. Do not require the
 -- observer to read that region or expose its private identity. Lock both
 -- implicated parents before the immutable quarantine becomes authoritative.
 PERFORM id FROM "Order" WHERE id IN (incoming."orderId",original."orderId") ORDER BY id FOR UPDATE;
 PERFORM id FROM "SandboxFundingIntent" WHERE id IN (incoming."intentId",original."intentId") ORDER BY id FOR UPDATE;
 SELECT "regionId" INTO region_id FROM "Order" WHERE id=incoming."orderId";
 IF NOT sandbox_instruction_actor(NEW."recordedById",region_id) OR NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current scoped quarantine observer and transaction required'; END IF;
 IF NEW.provider<>incoming.provider OR NEW."attemptNonce"<>incoming.nonce OR NEW.flow<>incoming.flow OR NEW."amountPiasters"<>incoming."amountPiasters" OR NEW.currency<>incoming.currency OR NEW."payeeKind"<>incoming."beneficiaryKind" OR NEW."payeeId"<>incoming."beneficiaryId" THEN RAISE EXCEPTION 'Exact conflicting attempt binding required'; END IF;
 IF NEW."occurredAt"<incoming."createdAt"-interval '30 seconds' OR NEW."occurredAt">statement_timestamp()+interval '30 seconds' OR NEW."occurredAt"<statement_timestamp()-interval '5 minutes' THEN RAISE EXCEPTION 'Current conflicting evidence time required'; END IF;
 NEW."recordedAt"=statement_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_outgoing_conflict_guard BEFORE INSERT ON "SandboxFundingOutgoingConflict" FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_conflict_guard();
CREATE OR REPLACE FUNCTION sandbox_outgoing_expected_state(attempt_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM "SandboxFundingOutgoingConflict" c WHERE c."attemptId"=attempt_id)
 OR EXISTS(SELECT 1 FROM "SandboxFundingOutgoingConflict" c JOIN "SandboxFundingOutgoingObservation" o ON o.id=c."observationId" WHERE o."attemptId"=attempt_id) THEN 'HELD_PROVIDER_CONFLICT'
 WHEN bool_or(outcome='CONFIRMED') AND bool_or(outcome='REJECTED_NO_FUNDS_MOVED') THEN 'HELD_PROVIDER_CONFLICT'
 WHEN bool_or(outcome='CONFIRMED') THEN 'PROVIDER_CONFIRMED' WHEN bool_or(outcome='REJECTED_NO_FUNDS_MOVED') THEN 'REJECTED_NO_FUNDS_MOVED'
 WHEN count(*)>0 THEN 'OUTCOME_UNKNOWN' ELSE 'EXECUTION_PENDING' END FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt_id;
$$;
CREATE OR REPLACE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE i."intentId"=intent_id AND sandbox_outgoing_expected_state(a.id)='HELD_PROVIDER_CONFLICT') THEN RAISE EXCEPTION 'Conflicting outgoing evidence requires reconciliation'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" attempt JOIN "SandboxFundingInstruction" instruction ON instruction.id=attempt."instructionId" WHERE instruction."intentId"=intent_id AND EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt.id) AND (sandbox_outgoing_expected_state(attempt.id)<>'REJECTED_NO_FUNDS_MOVED' OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=instruction.id ORDER BY version DESC LIMIT 1)<>'REJECTED_NO_FUNDS_MOVED')) THEN RAISE EXCEPTION 'Outgoing observations require reconciliation before new spending'; END IF;
 SELECT i.*,o."customerId",o."regionId",b.id AS branch_id,b.label AS branch_label,m.name AS merchant_name INTO scope
 FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId" JOIN "User" c ON c.id=o."customerId"
 WHERE i.id=intent_id AND i."isSandbox" AND o."isSandbox" AND i.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER')
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=b.id AND b."regionId"=o."regionId" AND m.category<>'PHARMACY' AND c."isActive" AND c.role='CUSTOMER'
 AND o.status IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY') AND v.status IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP')
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=i.id AND "reversalOfId" IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=v.id AND (status<>'UNPAID' OR "paidAt" IS NOT NULL));
 IF NOT FOUND THEN RAISE EXCEPTION 'Current platform instruction context required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t WHERE t."intentId"=intent_id AND NOT EXISTS(SELECT 1 FROM "SandboxFundingConfirmation" f WHERE f."transferId"=t.id)) THEN RAISE EXCEPTION 'Canonical fund reconciliation required'; END IF;
 SELECT count(*)::int,COALESCE(sum(CASE WHEN t.flow='CUSTOMER_TO_PLATFORM' THEN t."amountPiasters" WHEN t.flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER') THEN -t."amountPiasters" ELSE 0 END),0),
 COALESCE(sum(CASE WHEN t.flow IN ('CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT','PLATFORM_TO_MERCHANT') THEN t."amountPiasters" ELSE 0 END),0)
 INTO transfer_count,held,received FROM "SandboxFundingTransfer" t WHERE t."intentId"=intent_id;
 IF scope.mode='PLATFORM_MERCHANT' THEN
  flow='PLATFORM_TO_MERCHANT';kind='MERCHANT_BRANCH';party_id=scope.branch_id;label=scope.merchant_name||' • '||scope.branch_label;payable=scope."expectedPiasters"-received;
 ELSE
  SELECT count(DISTINCT c."riderId")::int INTO profiles FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=intent_id AND c.flow='RIDER_TO_MERCHANT';
  IF profiles<>1 THEN RAISE EXCEPTION 'One exact canonical rider beneficiary required'; END IF;
  SELECT r.id,u."displayName" INTO receiver FROM "Rider" r JOIN "User" u ON u.id=r."userId" WHERE u."isActive" AND u.role='RIDER' AND r.id IN (SELECT c."riderId" FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=intent_id AND c.flow='RIDER_TO_MERCHANT');
  IF NOT FOUND THEN RAISE EXCEPTION 'Current canonical rider beneficiary required'; END IF;
  SELECT COALESCE(sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" WHEN c.flow IN ('CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER') THEN -c."amountPiasters" ELSE 0 END),0) INTO recovered
  FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=intent_id AND c."riderId"=receiver.id;
  flow='PLATFORM_TO_RIDER';kind='RIDER';party_id=receiver.id;label=receiver."displayName";payable=recovered;
 END IF;
 SELECT COALESCE(sum(x."amountPiasters"),0) INTO reserved FROM "SandboxFundingInstruction" x
 JOIN LATERAL(SELECT e.state FROM "SandboxFundingInstructionEvent" e WHERE e."instructionId"=x.id ORDER BY e.version DESC LIMIT 1) last ON true
 WHERE x."intentId"=intent_id AND (except_id IS NULL OR x.id<>except_id) AND ((x."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED')) OR last.state IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','HELD_PROVIDER_CONFLICT'));
 funds=greatest(0,held-reserved);payable=greatest(0,payable-reserved);RETURN NEXT;
END; $$;

