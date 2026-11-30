CREATE TABLE "SandboxFundingOutgoingReceipt" (
 "attemptId" TEXT PRIMARY KEY CONSTRAINT sandbox_outgoing_receipt_attempt_fkey REFERENCES "SandboxFundingExecutionAttempt"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT sandbox_outgoing_receipt_ack_fkey FOREIGN KEY ("attemptId") REFERENCES "SandboxFundingBeneficiaryAcknowledgement"("attemptId") ON DELETE RESTRICT ON UPDATE CASCADE,
 "transferId" TEXT NOT NULL CONSTRAINT sandbox_outgoing_receipt_transfer_key UNIQUE CONSTRAINT sandbox_outgoing_receipt_transfer_fkey REFERENCES "SandboxFundingTransfer"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "instructionVersion" INTEGER NOT NULL CHECK ("instructionVersion">=4),
 "recordedById" TEXT NOT NULL CONSTRAINT sandbox_outgoing_receipt_actor_fkey REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER sandbox_outgoing_receipt_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingOutgoingReceipt" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
ALTER TABLE "SandboxFundingInstructionEvent" ADD COLUMN "outgoingReceiptAttemptId" TEXT CONSTRAINT sandbox_executed_event_receipt_key UNIQUE CONSTRAINT sandbox_executed_event_receipt_fkey REFERENCES "SandboxFundingOutgoingReceipt"("attemptId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SandboxFundingInstructionEvent" DROP CONSTRAINT sandbox_instruction_event_values;
ALTER TABLE "SandboxFundingInstructionEvent" ADD CONSTRAINT sandbox_instruction_event_values CHECK (version>0 AND state IN ('PROPOSED','APPROVED','REJECTED','CANCELLED','EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT','EXECUTED'));

CREATE FUNCTION sandbox_transfer_canonical(transfer_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "SandboxFundingConfirmation" WHERE "transferId"=transfer_id)
 OR EXISTS(SELECT 1 FROM "SandboxFundingOutgoingReceipt" WHERE "transferId"=transfer_id);
$$;
CREATE OR REPLACE FUNCTION sandbox_outgoing_expected_state(attempt_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM "SandboxFundingOutgoingConflict" c WHERE c."attemptId"=attempt_id)
 OR EXISTS(SELECT 1 FROM "SandboxFundingOutgoingConflict" c JOIN "SandboxFundingOutgoingObservation" o ON o.id=c."observationId" WHERE o."attemptId"=attempt_id) THEN 'HELD_PROVIDER_CONFLICT'
 WHEN bool_or(outcome='CONFIRMED') AND bool_or(outcome='REJECTED_NO_FUNDS_MOVED') THEN 'HELD_PROVIDER_CONFLICT'
 WHEN EXISTS(SELECT 1 FROM "SandboxFundingOutgoingReceipt" WHERE "attemptId"=attempt_id) THEN 'EXECUTED'
 WHEN bool_or(outcome='CONFIRMED') THEN 'PROVIDER_CONFIRMED' WHEN bool_or(outcome='REJECTED_NO_FUNDS_MOVED') THEN 'REJECTED_NO_FUNDS_MOVED'
 WHEN count(*)>0 THEN 'OUTCOME_UNKNOWN' ELSE 'EXECUTION_PENDING' END FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt_id;
$$;

-- Historical reconciliation of an already started movement. Cancellation,
-- closed/offline assignment or an expired pre-start control is not erased money.
-- except_transfer_id is only the new same-transaction exact outgoing fact when
-- called by its receipt guard; arbitrary existing facts must remain canonical.
CREATE FUNCTION sandbox_outgoing_posting_check(attempt_id text,actor_id text,except_transfer_id text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h record; ack record; proof record; latest record; funds bigint; due bigint; reserved bigint;
BEGIN
 SELECT i.*,f.mode,f."expectedPiasters",v."branchId",v.id AS vendor_id,o."customerId",o."regionId",a.provider,a.nonce INTO h
 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingIntent" f ON f.id=i."intentId" JOIN "VendorOrder" v ON v.id=f."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE a.id=attempt_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact outgoing attempt required'; END IF;
 PERFORM sandbox_finance_intent_lock(h."intentId");
 SELECT * INTO latest FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1;
 SELECT * INTO ack FROM "SandboxFundingBeneficiaryAcknowledgement" WHERE "attemptId"=attempt_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact beneficiary receipt required'; END IF;
 SELECT * INTO proof FROM "SandboxFundingOutgoingObservation" WHERE id=ack."providerObservationId";
 IF NOT FOUND OR NOT sandbox_instruction_actor(actor_id,h."regionId") OR actor_id=h."customerId" OR actor_id=ack."actorId"
 OR EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt_id AND "recordedById"=actor_id)
 OR NOT sandbox_beneficiary_visible(attempt_id,ack."actorId") OR NOT sandbox_beneficiary_independent(attempt_id,ack."actorId") THEN RAISE EXCEPTION 'Current independent finance and beneficiary authority required'; END IF;
 IF latest.state<>'PROVIDER_CONFIRMED' OR sandbox_outgoing_expected_state(attempt_id)<>'PROVIDER_CONFIRMED'
 OR ack."instructionVersion">latest.version OR ack."amountPiasters"<>h."amountPiasters" OR ack.currency<>h.currency
 OR proof."attemptId"<>attempt_id OR proof.outcome<>'CONFIRMED' OR proof.provider<>h.provider OR proof."attemptNonce"<>h.nonce
 OR proof.flow<>h.flow OR proof."amountPiasters"<>h."amountPiasters" OR proof.currency<>h.currency OR proof."payeeKind"<>h."beneficiaryKind" OR proof."payeeId"<>h."beneficiaryId" THEN RAISE EXCEPTION 'Current exact unconflicted acknowledged provider success required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE i."intentId"=h."intentId" AND sandbox_outgoing_expected_state(a.id)='HELD_PROVIDER_CONFLICT')
 OR EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=h."intentId" AND "reversalOfId" IS NOT NULL)
 OR EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=h.vendor_id AND (status<>'UNPAID' OR "paidAt" IS NOT NULL))
 OR EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t WHERE t."intentId"=h."intentId" AND (except_transfer_id IS NULL OR t.id<>except_transfer_id) AND NOT sandbox_transfer_canonical(t.id)) THEN RAISE EXCEPTION 'Canonical outgoing context requires reconciliation'; END IF;
 SELECT COALESCE(sum(CASE WHEN flow='CUSTOMER_TO_PLATFORM' THEN "amountPiasters" WHEN flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER') THEN -"amountPiasters" ELSE 0 END),0) INTO funds FROM "SandboxFundingTransfer" WHERE "intentId"=h."intentId" AND (except_transfer_id IS NULL OR id<>except_transfer_id);
 IF h.flow='PLATFORM_TO_MERCHANT' AND h.mode='PLATFORM_MERCHANT' AND h."beneficiaryKind"='MERCHANT_BRANCH' AND h."beneficiaryId"=h."branchId" THEN
  SELECT h."expectedPiasters"-COALESCE(sum("amountPiasters"),0) INTO due FROM "SandboxFundingTransfer" WHERE "intentId"=h."intentId" AND flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT','PLATFORM_TO_MERCHANT') AND (except_transfer_id IS NULL OR id<>except_transfer_id);
 ELSIF h.flow='PLATFORM_TO_RIDER' AND h.mode='PLATFORM_RIDER' AND h."beneficiaryKind"='RIDER' THEN
  IF (SELECT count(DISTINCT c."riderId") FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=h."intentId" AND c.flow='RIDER_TO_MERCHANT')<>1 THEN RAISE EXCEPTION 'One original canonical Rider required'; END IF;
  SELECT COALESCE(sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" ELSE -c."amountPiasters" END),0) INTO due FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=h."intentId" AND c."riderId"=h."beneficiaryId" AND c.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER');
  SELECT due-COALESCE(sum(t."amountPiasters"),0) INTO due FROM "SandboxFundingOutgoingReceipt" r JOIN "SandboxFundingTransfer" t ON t.id=r."transferId" JOIN "SandboxFundingExecutionAttempt" a ON a.id=r."attemptId" JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE t."intentId"=h."intentId" AND t.flow='PLATFORM_TO_RIDER' AND i."beneficiaryId"=h."beneficiaryId";
 ELSE RAISE EXCEPTION 'Exact outgoing beneficiary direction required'; END IF;
 SELECT COALESCE(sum(i."amountPiasters"),0) INTO reserved FROM "SandboxFundingInstruction" i JOIN LATERAL(SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=i.id ORDER BY version DESC LIMIT 1) last ON true
 WHERE i."intentId"=h."intentId" AND i.id<>h.id AND ((i."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED')) OR last.state IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','HELD_PROVIDER_CONFLICT'));
 IF h."amountPiasters">funds-reserved OR h."amountPiasters">due-reserved THEN RAISE EXCEPTION 'Canonical principal and other reservations must cover exact outgoing amount'; END IF;
END; $$;
CREATE FUNCTION sandbox_outgoing_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE h record;
BEGIN
 PERFORM sandbox_outgoing_posting_check(NEW."attemptId",NEW."recordedById",NEW."transferId");
 SELECT i.*,ack."providerObservationId" INTO h FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingBeneficiaryAcknowledgement" ack ON ack."attemptId"=a.id WHERE a.id=NEW."attemptId";
 IF NEW."createdTransactionId"<>txid_current() OR NEW."instructionVersion"<>(SELECT max(version) FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id)
 OR NOT EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t JOIN "SandboxFinancialJournal" j ON j."transferId"=t.id JOIN "SandboxFundingOutgoingObservation" proof ON proof.id=h."providerObservationId"
 WHERE t.id=NEW."transferId" AND t."intentId"=h."intentId" AND t.flow=h.flow AND t."amountPiasters"=h."amountPiasters" AND t.currency=h.currency AND t."recordedById"=NEW."recordedById" AND t."verificationMethod"='SANDBOX_PROVIDER' AND t."verificationReference"='mock:'||proof."eventId" AND j."createdTransactionId"=txid_current()) THEN RAISE EXCEPTION 'Atomic exact outgoing transfer journal and receipt required'; END IF;
 NEW."createdAt"=statement_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_outgoing_receipt_guard BEFORE INSERT ON "SandboxFundingOutgoingReceipt" FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_receipt_guard();
CREATE FUNCTION sandbox_outgoing_receipt_complete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingInstructionEvent" e JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=e."instructionId" WHERE a.id=NEW."attemptId" AND e."outgoingReceiptAttemptId"=NEW."attemptId" AND e.state='EXECUTED' AND e.version=NEW."instructionVersion"+1 AND e."actorId"=NEW."recordedById") THEN RAISE EXCEPTION 'Atomic executed outgoing event required'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_outgoing_receipt_complete AFTER INSERT ON "SandboxFundingOutgoingReceipt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_receipt_complete();
CREATE FUNCTION sandbox_outgoing_transfer_complete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER') AND NEW."verificationMethod"='SANDBOX_PROVIDER' AND NOT EXISTS(SELECT 1 FROM "SandboxFundingOutgoingReceipt" WHERE "transferId"=NEW.id) THEN RAISE EXCEPTION 'Canonical outgoing receipt required'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_outgoing_transfer_complete AFTER INSERT ON "SandboxFundingTransfer" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_transfer_complete();

CREATE OR REPLACE FUNCTION sandbox_instruction_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; previous record; region_id text; budget record; evidence record;
BEGIN
 SELECT * INTO header FROM "SandboxFundingInstruction" WHERE id=NEW."instructionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Instruction required'; END IF;
 PERFORM sandbox_finance_intent_lock(header."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=header."intentId";
 IF NOT sandbox_instruction_actor(NEW."actorId",region_id) THEN RAISE EXCEPTION 'Current instruction reviewer required'; END IF;
 SELECT * INTO previous FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=NEW."instructionId" ORDER BY version DESC LIMIT 1;
 IF NEW."outgoingReceiptAttemptId" IS NOT NULL THEN
  IF NEW."observationId" IS NOT NULL OR previous.state<>'PROVIDER_CONFIRMED' OR NEW.state<>'EXECUTED' OR NEW.version<>previous.version+1
  OR NOT EXISTS(SELECT 1 FROM "SandboxFundingOutgoingReceipt" r JOIN "SandboxFundingExecutionAttempt" a ON a.id=r."attemptId" WHERE r."attemptId"=NEW."outgoingReceiptAttemptId" AND a."instructionId"=header.id AND r."instructionVersion"=previous.version AND r."recordedById"=NEW."actorId" AND r."createdTransactionId"=txid_current()) THEN RAISE EXCEPTION 'Atomic canonical outgoing execution receipt required'; END IF;
  NEW."createdAt"=statement_timestamp();RETURN NEW;
 END IF;
 IF NEW."observationId" IS NOT NULL THEN
  IF previous.id IS NULL OR previous.state NOT IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT','EXECUTED') OR NEW.version<>previous.version+1 THEN RAISE EXCEPTION 'Current observation transition required'; END IF;
  SELECT o.*,a."instructionId" INTO evidence FROM "SandboxFundingOutgoingObservation" o JOIN "SandboxFundingExecutionAttempt" a ON a.id=o."attemptId" WHERE o.id=NEW."observationId";
  IF NOT FOUND OR evidence."instructionId"<>header.id OR evidence."recordedById"<>NEW."actorId" OR evidence."createdTransactionId"<>txid_current() OR NEW.state<>sandbox_outgoing_expected_state(evidence."attemptId") THEN RAISE EXCEPTION 'Atomic evidence-derived outgoing state required'; END IF;
  NEW."createdAt"=statement_timestamp();RETURN NEW;
 END IF;
 IF NEW.state IN ('OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT','EXECUTED') THEN RAISE EXCEPTION 'Linked outgoing evidence required'; END IF;

 IF previous.id IS NULL THEN
  IF NEW.version<>1 OR NEW.state<>'PROPOSED' OR NEW."actorId"<>header."createdById" THEN RAISE EXCEPTION 'Atomic initial instruction event required'; END IF;
 ELSE
  IF NEW.version<>previous.version+1 OR previous.state IN ('REJECTED','CANCELLED','EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT','EXECUTED') OR NEW.state='PROPOSED' OR previous.state='APPROVED' AND NEW.state NOT IN ('CANCELLED','EXECUTION_PENDING') THEN RAISE EXCEPTION 'Stale instruction transition'; END IF;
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


CREATE OR REPLACE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE i."intentId"=intent_id AND sandbox_outgoing_expected_state(a.id)='HELD_PROVIDER_CONFLICT') THEN RAISE EXCEPTION 'Conflicting outgoing evidence requires reconciliation'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" attempt JOIN "SandboxFundingInstruction" instruction ON instruction.id=attempt."instructionId" WHERE instruction."intentId"=intent_id AND EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt.id) AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=instruction.id ORDER BY version DESC LIMIT 1)<>sandbox_outgoing_expected_state(attempt.id))) THEN RAISE EXCEPTION 'Outgoing observations require reconciliation before new spending'; END IF;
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
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t WHERE t."intentId"=intent_id AND NOT sandbox_transfer_canonical(t.id)) THEN RAISE EXCEPTION 'Canonical fund reconciliation required'; END IF;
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
  SELECT recovered-COALESCE(sum(t."amountPiasters"),0) INTO recovered FROM "SandboxFundingOutgoingReceipt" receipt JOIN "SandboxFundingTransfer" t ON t.id=receipt."transferId" JOIN "SandboxFundingExecutionAttempt" a ON a.id=receipt."attemptId" JOIN "SandboxFundingInstruction" x ON x.id=a."instructionId" WHERE t."intentId"=intent_id AND t.flow='PLATFORM_TO_RIDER' AND x."beneficiaryId"=receiver.id;
  flow='PLATFORM_TO_RIDER';kind='RIDER';party_id=receiver.id;label=receiver."displayName";payable=recovered;
 END IF;
 SELECT COALESCE(sum(x."amountPiasters"),0) INTO reserved FROM "SandboxFundingInstruction" x
 JOIN LATERAL(SELECT e.state FROM "SandboxFundingInstructionEvent" e WHERE e."instructionId"=x.id ORDER BY e.version DESC LIMIT 1) last ON true
 WHERE x."intentId"=intent_id AND (except_id IS NULL OR x.id<>except_id) AND ((x."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED')) OR last.state IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','HELD_PROVIDER_CONFLICT'));
 funds=greatest(0,held-reserved);payable=greatest(0,payable-reserved);RETURN NEXT;
END; $$;

