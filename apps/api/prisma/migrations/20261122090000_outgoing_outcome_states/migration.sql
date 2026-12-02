-- Evidence history is retained. Only new observations require an atomic
-- state event; pre-migration observations remain held until a new valid result.
ALTER TABLE "SandboxFundingInstructionEvent" ADD COLUMN "observationId" TEXT UNIQUE REFERENCES "SandboxFundingOutgoingObservation"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SandboxFundingInstructionEvent" DROP CONSTRAINT sandbox_instruction_event_values;
ALTER TABLE "SandboxFundingInstructionEvent" ADD CONSTRAINT sandbox_instruction_event_values CHECK (version>0 AND state IN ('PROPOSED','APPROVED','REJECTED','CANCELLED','EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT'));
CREATE FUNCTION sandbox_outgoing_expected_state(attempt_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN bool_or(outcome='CONFIRMED') AND bool_or(outcome='REJECTED_NO_FUNDS_MOVED') THEN 'HELD_PROVIDER_CONFLICT'
 WHEN bool_or(outcome='CONFIRMED') THEN 'PROVIDER_CONFIRMED' WHEN bool_or(outcome='REJECTED_NO_FUNDS_MOVED') THEN 'REJECTED_NO_FUNDS_MOVED'
 WHEN count(*)>0 THEN 'OUTCOME_UNKNOWN' ELSE 'EXECUTION_PENDING' END FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt_id;
$$;
CREATE OR REPLACE FUNCTION sandbox_instruction_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; previous record; region_id text; budget record; evidence record;
BEGIN
 SELECT * INTO header FROM "SandboxFundingInstruction" WHERE id=NEW."instructionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Instruction required'; END IF;
 PERFORM sandbox_finance_intent_lock(header."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=header."intentId";
 IF NOT sandbox_instruction_actor(NEW."actorId",region_id) THEN RAISE EXCEPTION 'Current instruction reviewer required'; END IF;
 SELECT * INTO previous FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=NEW."instructionId" ORDER BY version DESC LIMIT 1;
 IF NEW."observationId" IS NOT NULL THEN
  IF previous.id IS NULL OR previous.state NOT IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT') OR NEW.version<>previous.version+1 THEN RAISE EXCEPTION 'Current observation transition required'; END IF;
  SELECT o.*,a."instructionId" INTO evidence FROM "SandboxFundingOutgoingObservation" o JOIN "SandboxFundingExecutionAttempt" a ON a.id=o."attemptId" WHERE o.id=NEW."observationId";
  IF NOT FOUND OR evidence."instructionId"<>header.id OR evidence."recordedById"<>NEW."actorId" OR evidence."createdTransactionId"<>txid_current() OR NEW.state<>sandbox_outgoing_expected_state(evidence."attemptId") THEN RAISE EXCEPTION 'Atomic evidence-derived outgoing state required'; END IF;
  NEW."createdAt"=statement_timestamp();RETURN NEW;
 END IF;
 IF NEW.state IN ('OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT') THEN RAISE EXCEPTION 'Linked outgoing evidence required'; END IF;

 IF previous.id IS NULL THEN
  IF NEW.version<>1 OR NEW.state<>'PROPOSED' OR NEW."actorId"<>header."createdById" THEN RAISE EXCEPTION 'Atomic initial instruction event required'; END IF;
 ELSE
  IF NEW.version<>previous.version+1 OR previous.state IN ('REJECTED','CANCELLED','EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT') OR NEW.state='PROPOSED' OR previous.state='APPROVED' AND NEW.state NOT IN ('CANCELLED','EXECUTION_PENDING') THEN RAISE EXCEPTION 'Stale instruction transition'; END IF;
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

CREATE FUNCTION sandbox_outgoing_observation_complete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingInstructionEvent" e JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=e."instructionId" WHERE e."observationId"=NEW.id AND a.id=NEW."attemptId" AND e."actorId"=NEW."recordedById") THEN RAISE EXCEPTION 'Atomic outgoing observation state required'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_outgoing_observation_complete AFTER INSERT ON "SandboxFundingOutgoingObservation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_observation_complete();
CREATE OR REPLACE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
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

CREATE OR REPLACE FUNCTION sandbox_inflight_compensation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."reversalOfId" IS NOT NULL THEN
  PERFORM sandbox_finance_intent_lock(NEW."intentId");
  IF EXISTS(SELECT 1 FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE i."intentId"=NEW."intentId" AND (sandbox_outgoing_expected_state(a.id)<>'REJECTED_NO_FUNDS_MOVED' OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=i.id ORDER BY version DESC LIMIT 1)<>'REJECTED_NO_FUNDS_MOVED')) THEN RAISE EXCEPTION 'Outgoing attempt requires reconciliation before compensation'; END IF;
 END IF;RETURN NEW;
END; $$;
