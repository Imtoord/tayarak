CREATE TABLE "SandboxFundingBeneficiaryAcknowledgement" (
 "attemptId" TEXT PRIMARY KEY REFERENCES "SandboxFundingExecutionAttempt"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "instructionVersion" INTEGER NOT NULL CHECK ("instructionVersion">=4),
 "amountPiasters" INTEGER NOT NULL CHECK ("amountPiasters">0),currency TEXT NOT NULL DEFAULT 'EGP' CHECK (currency='EGP'),
 "providerObservationId" TEXT NOT NULL UNIQUE REFERENCES "SandboxFundingOutgoingObservation"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),"createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sandbox_instruction_beneficiary_lookup ON "SandboxFundingInstruction"("beneficiaryKind","beneficiaryId","createdAt",id);
CREATE FUNCTION sandbox_beneficiary_visible(attempt_id text,actor_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" instruction ON instruction.id=a."instructionId"
 JOIN "SandboxFundingIntent" i ON i.id=instruction."intentId" JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" vendor ON vendor.id=b."vendorId"
 JOIN "User" actor ON actor.id=actor_id AND actor."isActive"
 WHERE a.id=attempt_id AND i."isSandbox" AND o."isSandbox" AND b."regionId"=o."regionId" AND vendor.category<>'PHARMACY'
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=b.id
 AND ((instruction.flow='PLATFORM_TO_MERCHANT' AND i.mode='PLATFORM_MERCHANT' AND instruction."beneficiaryKind"='MERCHANT_BRANCH' AND instruction."beneficiaryId"=b.id AND actor.role='MERCHANT' AND EXISTS(SELECT 1 FROM "BranchMembership" WHERE "userId"=actor_id AND "branchId"=b.id))
 OR (instruction.flow='PLATFORM_TO_RIDER' AND i.mode='PLATFORM_RIDER' AND instruction."beneficiaryKind"='RIDER' AND actor.role='RIDER'
 AND EXISTS(SELECT 1 FROM "Rider" rider WHERE rider.id=instruction."beneficiaryId" AND rider."userId"=actor_id
 AND EXISTS(SELECT 1 FROM "SandboxFundingClaim" claim JOIN "SandboxFundingConfirmation" confirmation ON confirmation."claimId"=claim.id WHERE claim."intentId"=i.id AND claim.flow='RIDER_TO_MERCHANT' AND claim."riderId"=rider.id)))));
$$;
CREATE FUNCTION sandbox_beneficiary_independent(attempt_id text,actor_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingIntent" f ON f.id=i."intentId" JOIN "VendorOrder" v ON v.id=f."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
 WHERE a.id=attempt_id AND actor_id<>i."createdById" AND actor_id<>a."initiatedById" AND actor_id<>o."customerId"
 AND NOT EXISTS(SELECT 1 FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=i.id AND version=2 AND "actorId"=actor_id)
 AND NOT EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=a.id AND "recordedById"=actor_id));
$$;
CREATE FUNCTION sandbox_beneficiary_ack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; latest record; proof record;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 SELECT i.*,a.id AS attempt_id INTO header FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE a.id=NEW."attemptId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Exact beneficiary attempt required'; END IF;
 PERFORM sandbox_finance_intent_lock(header."intentId");
 IF NOT sandbox_beneficiary_visible(NEW."attemptId",NEW."actorId") OR NOT sandbox_beneficiary_independent(NEW."attemptId",NEW."actorId") OR NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current independent exact beneficiary and transaction required'; END IF;
 SELECT * INTO latest FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=header.id ORDER BY version DESC LIMIT 1;
 SELECT * INTO proof FROM "SandboxFundingOutgoingObservation" WHERE id=NEW."providerObservationId";
 IF latest.version<>NEW."instructionVersion" OR latest.state<>'PROVIDER_CONFIRMED' OR sandbox_outgoing_expected_state(NEW."attemptId")<>'PROVIDER_CONFIRMED'
 OR proof.id IS NULL OR proof."attemptId"<>NEW."attemptId" OR proof.outcome<>'CONFIRMED' OR NEW."amountPiasters"<>header."amountPiasters" OR NEW.currency<>header.currency THEN RAISE EXCEPTION 'Current exact unconflicted confirmed beneficiary amount required'; END IF;
 NEW."createdAt"=statement_timestamp();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_beneficiary_ack_guard BEFORE INSERT ON "SandboxFundingBeneficiaryAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_beneficiary_ack_guard();
CREATE TRIGGER sandbox_beneficiary_ack_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingBeneficiaryAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
