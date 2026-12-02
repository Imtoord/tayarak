CREATE TABLE "SandboxFundingOutgoingObservation" (
 id TEXT PRIMARY KEY,
 "attemptId" TEXT NOT NULL REFERENCES "SandboxFundingExecutionAttempt"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "eventId" TEXT NOT NULL UNIQUE CHECK ("eventId" ~ '^sandbox_outgoing_[A-Za-z0-9_-]{16,80}$'),
 "payloadDigest" TEXT NOT NULL UNIQUE CHECK ("payloadDigest" ~ '^[a-f0-9]{64}$'),
 provider TEXT NOT NULL CHECK (provider='TAYARAK_SIGNED_MOCK_OUTGOING_V1'),
 "attemptNonce" TEXT NOT NULL CHECK ("attemptNonce" ~ '^[a-f0-9]{64}$'),
 flow TEXT NOT NULL CHECK (flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER')),
 "amountPiasters" INTEGER NOT NULL CHECK ("amountPiasters">0), currency TEXT NOT NULL DEFAULT 'EGP' CHECK (currency='EGP'),
 "payeeKind" TEXT NOT NULL, "payeeId" TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK (outcome IN ('CONFIRMED','REJECTED_NO_FUNDS_MOVED','UNKNOWN')),
 "occurredAt" TIMESTAMPTZ(3) NOT NULL,
 "recordedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SandboxFundingOutgoingObservation_attemptId_recordedAt_id_idx" ON "SandboxFundingOutgoingObservation"("attemptId","recordedAt",id);
CREATE TRIGGER sandbox_outgoing_observation_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingOutgoingObservation" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_outgoing_observation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; attempt record; region_id text;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 SELECT * INTO attempt FROM "SandboxFundingExecutionAttempt" WHERE id=NEW."attemptId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact outgoing attempt required'; END IF;
 SELECT * INTO header FROM "SandboxFundingInstruction" WHERE id=attempt."instructionId";
 PERFORM sandbox_finance_intent_lock(header."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=header."intentId";
 IF NOT sandbox_instruction_actor(NEW."recordedById",region_id) OR NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current scoped outgoing observer and transaction required'; END IF;
 IF NEW.provider<>attempt.provider OR NEW."attemptNonce"<>attempt.nonce OR NEW.flow<>header.flow OR NEW."amountPiasters"<>header."amountPiasters" OR NEW.currency<>header.currency OR NEW."payeeKind"<>header."beneficiaryKind" OR NEW."payeeId"<>header."beneficiaryId" THEN RAISE EXCEPTION 'Exact outgoing instruction binding required'; END IF;
 -- Operational cancellation, expiry or original approver revocation must not
 -- discard a result for an attempt that was already validly started.
 IF NEW."occurredAt"<attempt."createdAt"-interval '30 seconds' OR NEW."occurredAt">statement_timestamp()+interval '30 seconds' OR NEW."occurredAt"<statement_timestamp()-interval '5 minutes' THEN RAISE EXCEPTION 'Current outgoing observation time required'; END IF;
 NEW."recordedAt"=statement_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_outgoing_observation_guard BEFORE INSERT ON "SandboxFundingOutgoingObservation" FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_observation_guard();

-- An unresolved started attempt cannot be corrected with a simple arithmetic
-- reversal: its result may arrive later. This is not a refund workflow.
CREATE FUNCTION sandbox_inflight_compensation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."reversalOfId" IS NOT NULL THEN
  PERFORM sandbox_finance_intent_lock(NEW."intentId");
  IF EXISTS(SELECT 1 FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE i."intentId"=NEW."intentId") THEN RAISE EXCEPTION 'Outgoing attempt requires reconciliation before compensation'; END IF;
 END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_inflight_compensation_guard BEFORE INSERT ON "SandboxFinancialJournal" FOR EACH ROW EXECUTE FUNCTION sandbox_inflight_compensation_guard();

CREATE OR REPLACE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" observation JOIN "SandboxFundingExecutionAttempt" attempt ON attempt.id=observation."attemptId" JOIN "SandboxFundingInstruction" instruction ON instruction.id=attempt."instructionId" WHERE instruction."intentId"=intent_id) THEN RAISE EXCEPTION 'Outgoing observations require reconciliation before new spending'; END IF;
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
 WHERE x."intentId"=intent_id AND (except_id IS NULL OR x.id<>except_id) AND ((x."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED')) OR last.state='EXECUTION_PENDING');
 funds=greatest(0,held-reserved);payable=greatest(0,payable-reserved);RETURN NEXT;
END; $$;
