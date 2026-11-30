CREATE TABLE "SandboxFundingExecutionAttempt" (
 id TEXT PRIMARY KEY, "instructionId" TEXT NOT NULL UNIQUE REFERENCES "SandboxFundingInstruction"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "initiatedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "approvedVersion" INTEGER NOT NULL CHECK ("approvedVersion"=2), nonce TEXT NOT NULL UNIQUE CHECK (nonce ~ '^[a-f0-9]{64}$'),
 provider TEXT NOT NULL DEFAULT 'TAYARAK_SIGNED_MOCK_OUTGOING_V1' CHECK (provider='TAYARAK_SIGNED_MOCK_OUTGOING_V1'),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER sandbox_attempt_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingExecutionAttempt" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE OR REPLACE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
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
ALTER TABLE "SandboxFundingInstructionEvent" DROP CONSTRAINT sandbox_instruction_event_values;
ALTER TABLE "SandboxFundingInstructionEvent" ADD CONSTRAINT sandbox_instruction_event_values CHECK (version BETWEEN 1 AND 3 AND state IN ('PROPOSED','APPROVED','REJECTED','CANCELLED','EXECUTION_PENDING'));
CREATE OR REPLACE FUNCTION sandbox_instruction_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; previous record; region_id text; budget record;
BEGIN
 SELECT * INTO header FROM "SandboxFundingInstruction" WHERE id=NEW."instructionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Instruction required'; END IF;
 PERFORM sandbox_finance_intent_lock(header."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=header."intentId";
 IF NOT sandbox_instruction_actor(NEW."actorId",region_id) THEN RAISE EXCEPTION 'Current instruction reviewer required'; END IF;
 SELECT * INTO previous FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=NEW."instructionId" ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN
  IF NEW.version<>1 OR NEW.state<>'PROPOSED' OR NEW."actorId"<>header."createdById" THEN RAISE EXCEPTION 'Atomic initial instruction event required'; END IF;
 ELSE
  IF NEW.version<>previous.version+1 OR previous.state IN ('REJECTED','CANCELLED','EXECUTION_PENDING') OR NEW.state='PROPOSED' OR previous.state='APPROVED' AND NEW.state NOT IN ('CANCELLED','EXECUTION_PENDING') THEN RAISE EXCEPTION 'Stale instruction transition'; END IF;
  IF NEW.state='EXECUTION_PENDING' AND (previous.state<>'APPROVED' OR NOT EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a WHERE a."instructionId"=header.id AND a."approvedVersion"=previous.version AND a."initiatedById"=NEW."actorId" AND a."createdTransactionId"=txid_current())) THEN RAISE EXCEPTION 'Atomic approved mock attempt required'; END IF;
  IF NEW.state IN ('APPROVED','REJECTED') AND NEW."actorId"=header."createdById" THEN RAISE EXCEPTION 'Independent instruction reviewer required'; END IF;
  IF NEW.state='APPROVED' THEN
   IF header."expiresAt"<=sandbox_instruction_now() OR NOT sandbox_instruction_actor(header."createdById",region_id) THEN RAISE EXCEPTION 'Current unexpired instruction creator required'; END IF;
   SELECT * INTO budget FROM sandbox_instruction_budget(header."intentId",header.id);
   IF header.flow<>budget.flow OR header."beneficiaryId"<>budget.party_id OR header."beneficiaryKind"<>budget.kind OR header."amountPiasters">least(budget.funds,budget.payable) THEN RAISE EXCEPTION 'Current funded beneficiary reservation required'; END IF;
  END IF;
 END IF;
 NEW."createdAt"=sandbox_instruction_now();RETURN NEW;
END; $$;
CREATE FUNCTION sandbox_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; latest record; region_id text; budget record;
BEGIN
 SELECT * INTO header FROM "SandboxFundingInstruction" WHERE id=NEW."instructionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Instruction required'; END IF;
 PERFORM sandbox_finance_intent_lock(header."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=header."intentId";
 SELECT * INTO latest FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=header.id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR latest.state<>'APPROVED' OR latest.version<>NEW."approvedVersion" OR latest."actorId"=header."createdById" OR header."expiresAt"<=sandbox_instruction_now()
 OR NOT sandbox_instruction_actor(header."createdById",region_id) OR NOT sandbox_instruction_actor(latest."actorId",region_id) OR NOT sandbox_instruction_actor(NEW."initiatedById",region_id)
 OR NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current independently approved unexpired mock attempt required'; END IF;
 SELECT * INTO budget FROM sandbox_instruction_budget(header."intentId",header.id);
 IF header.flow<>budget.flow OR header."beneficiaryKind"<>budget.kind OR header."beneficiaryId"<>budget.party_id OR header."amountPiasters">least(budget.funds,budget.payable) THEN RAISE EXCEPTION 'Exact funded attempt beneficiary required'; END IF;
 NEW."createdAt"=sandbox_instruction_now();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_attempt_guard BEFORE INSERT ON "SandboxFundingExecutionAttempt" FOR EACH ROW EXECUTE FUNCTION sandbox_attempt_guard();
CREATE FUNCTION sandbox_attempt_complete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=NEW."instructionId" AND version=NEW."approvedVersion"+1 AND state='EXECUTION_PENDING' AND "actorId"=NEW."initiatedById") THEN RAISE EXCEPTION 'Atomic mock attempt state required'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_attempt_complete AFTER INSERT ON "SandboxFundingExecutionAttempt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_attempt_complete();
