-- Metadata triage only. No review status participates in money/cash authority.
CREATE TABLE "SandboxFinanceReviewEvent" (
 "intentId" TEXT NOT NULL CONSTRAINT sandbox_finance_review_intent_fkey REFERENCES "SandboxFundingIntent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 version INTEGER NOT NULL CHECK (version>0),
 state TEXT NOT NULL CHECK (state IN ('OPENED','INVESTIGATING','AWAITING_EVIDENCE','AWAITING_BUSINESS_DECISION','REVIEWED_STILL_HELD')),
 reason TEXT NOT NULL CHECK (reason IN ('PROVIDER_EVIDENCE_CONFLICT','COMPENSATION_UNRECONCILED','UNBOUND_FINANCIAL_FACTS','LEGACY_MERCHANT_PAYMENT','BENEFICIARY_AUTHORITY_CHANGED','OUTGOING_RESULT_UNKNOWN','CANCELLED_GOODS_REVIEW')),
 "actorId" TEXT NOT NULL CONSTRAINT sandbox_finance_review_actor_fkey REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT sandbox_finance_review_pkey PRIMARY KEY("intentId",version)
);
CREATE TRIGGER sandbox_finance_review_immutable BEFORE UPDATE OR DELETE ON "SandboxFinanceReviewEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_finance_review_reason(intent_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE
 WHEN EXISTS(SELECT 1 FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE i."intentId"=intent_id AND sandbox_outgoing_expected_state(a.id)='HELD_PROVIDER_CONFLICT') THEN 'PROVIDER_EVIDENCE_CONFLICT'
 WHEN EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=intent_id AND "reversalOfId" IS NOT NULL) THEN 'COMPENSATION_UNRECONCILED'
 WHEN EXISTS(SELECT 1 FROM "SandboxFundingTransfer" WHERE "intentId"=intent_id AND NOT sandbox_transfer_canonical(id)) THEN 'UNBOUND_FINANCIAL_FACTS'
 WHEN EXISTS(SELECT 1 FROM "MerchantPayment" m JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=m."vendorOrderId" WHERE i.id=intent_id AND (m.status<>'UNPAID' OR m."paidAt" IS NOT NULL)) THEN 'LEGACY_MERCHANT_PAYMENT'
 WHEN EXISTS(SELECT 1 FROM "SandboxFundingBeneficiaryAcknowledgement" ack JOIN "SandboxFundingExecutionAttempt" a ON a.id=ack."attemptId" JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE i."intentId"=intent_id AND NOT EXISTS(SELECT 1 FROM "SandboxFundingOutgoingReceipt" WHERE "attemptId"=a.id) AND (NOT sandbox_beneficiary_visible(a.id,ack."actorId") OR NOT sandbox_beneficiary_independent(a.id,ack."actorId"))) THEN 'BENEFICIARY_AUTHORITY_CHANGED'
 WHEN EXISTS(SELECT 1 FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE i."intentId"=intent_id AND sandbox_outgoing_expected_state(a.id)='OUTCOME_UNKNOWN') THEN 'OUTGOING_RESULT_UNKNOWN'
 WHEN EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "CancellationRequest" c ON c."orderId"=v."orderId" WHERE i.id=intent_id AND EXISTS(SELECT 1 FROM "SandboxFundingTransfer" WHERE "intentId"=i.id)) THEN 'CANCELLED_GOODS_REVIEW'
 ELSE NULL END;
$$;
CREATE FUNCTION sandbox_finance_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_reason text; last_event record; opener text; region_id text;
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId" WHERE i.id=NEW."intentId" AND i."isSandbox" AND o."isSandbox" AND b."regionId"=o."regionId" AND m.category<>'PHARMACY' AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=v."branchId") THEN RAISE EXCEPTION 'Exact consented sandbox finance review context required'; END IF;
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=NEW."intentId";
 IF NOT sandbox_instruction_actor(NEW."actorId",region_id) OR NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current scoped finance reviewer and transaction required'; END IF;
 current_reason=sandbox_finance_review_reason(NEW."intentId");
 IF current_reason IS NULL OR NEW.reason<>current_reason THEN RAISE EXCEPTION 'Current server-derived financial exception required'; END IF;
 SELECT * INTO last_event FROM "SandboxFinanceReviewEvent" WHERE "intentId"=NEW."intentId" ORDER BY version DESC LIMIT 1;
 IF last_event.version IS NULL THEN
  IF NEW.version<>1 OR NEW.state<>'OPENED' THEN RAISE EXCEPTION 'Initial opened finance review required'; END IF;
 ELSE
  IF NEW.version<>last_event.version+1 OR NEW.state='OPENED' OR (NEW.state=last_event.state AND NEW.reason=last_event.reason) THEN RAISE EXCEPTION 'Current changed finance review version required'; END IF;
 END IF;
 SELECT "actorId" INTO opener FROM "SandboxFinanceReviewEvent" WHERE "intentId"=NEW."intentId" AND version=1;
 IF NEW.state='REVIEWED_STILL_HELD' AND (opener IS NULL OR opener=NEW."actorId") THEN RAISE EXCEPTION 'Independent finance review required'; END IF;
 IF (SELECT count(*) FROM "SandboxFinanceReviewEvent" WHERE "intentId"=NEW."intentId" AND "actorId"=NEW."actorId" AND "createdAt">statement_timestamp()-interval '1 hour')>=20 THEN RAISE EXCEPTION 'Finance review rate limit for this arrangement'; END IF;
 NEW."createdAt"=statement_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_finance_review_guard BEFORE INSERT ON "SandboxFinanceReviewEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_review_guard();
