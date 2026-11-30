CREATE TABLE "SandboxFundingAcknowledgement" (
 "claimId" TEXT PRIMARY KEY REFERENCES "SandboxFundingClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "claimVersion" INTEGER NOT NULL CHECK ("claimVersion" BETWEEN 1 AND 2),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "SandboxFundingConfirmation" (
 "claimId" TEXT PRIMARY KEY REFERENCES "SandboxFundingClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "transferId" TEXT NOT NULL UNIQUE REFERENCES "SandboxFundingTransfer"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 provider TEXT NOT NULL CHECK (provider='TAYARAK_SIGNED_MOCK_V1'),
 "eventId" TEXT NOT NULL UNIQUE CHECK ("eventId" ~ '^sandbox_event_[A-Za-z0-9_-]{16,80}$'),
 "payloadDigest" TEXT NOT NULL CHECK ("payloadDigest" ~ '^[a-f0-9]{64}$'),
 "claimVersion" INTEGER NOT NULL CHECK ("claimVersion" BETWEEN 1 AND 2),
 "recordedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "eventOccurredAt" TIMESTAMPTZ(3) NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER sandbox_ack_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE TRIGGER sandbox_confirmation_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingConfirmation" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_direct_claim_open(claim_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; latest record;
BEGIN
 SELECT "intentId" INTO c FROM "SandboxFundingClaim" WHERE id=claim_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim required'; END IF;
 PERFORM sandbox_finance_intent_lock(c."intentId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaim" claim JOIN "SandboxFundingIntent" i ON i.id=claim."intentId"
 JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id JOIN "VendorOrder" v ON v.id=i."vendorOrderId"
 JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId"
 JOIN "User" customer ON customer.id=o."customerId"
 WHERE claim.id=claim_id AND i.mode='CUSTOMER_DIRECT' AND claim.flow='CUSTOMER_TO_MERCHANT' AND claim."riderId" IS NULL
 AND i."isSandbox" AND o."isSandbox" AND o.status IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY')
 AND v.status IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP') AND m.category<>'PHARMACY' AND b."regionId"=o."regionId"
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=v."branchId" AND claim."merchantBranchId"=v."branchId"
 AND claim."payerUserId"=o."customerId" AND customer.role='CUSTOMER' AND customer."isActive"
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND NOT EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=v.id AND status<>'UNPAID')
 AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=i.id AND "reversalOfId" IS NOT NULL)) THEN RAISE EXCEPTION 'Direct financial context changed'; END IF;
 SELECT * INTO latest FROM "SandboxFundingClaimEvent" WHERE "claimId"=claim_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR latest.state NOT IN ('SUBMITTED','VERIFICATION_PENDING') THEN RAISE EXCEPTION 'Open direct claim required'; END IF;
END; $$;
CREATE FUNCTION sandbox_ack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_direct_claim_open(NEW."claimId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaim" c JOIN "User" u ON u.id=NEW."actorId"
 JOIN "BranchMembership" g ON g."userId"=u.id AND g."branchId"=c."merchantBranchId"
 JOIN "SandboxFundingClaimEvent" e ON e."claimId"=c.id AND e.version=NEW."claimVersion"
 WHERE c.id=NEW."claimId" AND u.role='MERCHANT' AND u."isActive" AND u.id<>c."payerUserId"
 AND e.version=(SELECT max(version) FROM "SandboxFundingClaimEvent" WHERE "claimId"=c.id)) THEN RAISE EXCEPTION 'Independent current merchant acknowledgement required'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_ack_guard BEFORE INSERT ON "SandboxFundingAcknowledgement" FOR EACH ROW EXECUTE FUNCTION sandbox_ack_guard();
CREATE FUNCTION sandbox_confirmation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_direct_claim_open(NEW."claimId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaim" c JOIN "SandboxFundingIntent" i ON i.id=c."intentId"
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
 JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "SandboxFundingAcknowledgement" a ON a."claimId"=c.id JOIN "User" merchant ON merchant.id=a."actorId"
 JOIN "BranchMembership" g ON g."userId"=merchant.id AND g."branchId"=c."merchantBranchId"
 JOIN "User" finance ON finance.id=NEW."recordedById"
 JOIN "SandboxFundingTransfer" t ON t.id=NEW."transferId" JOIN "SandboxFinancialJournal" j ON j."transferId"=t.id
 WHERE c.id=NEW."claimId" AND merchant.role='MERCHANT' AND merchant."isActive" AND finance."isActive"
 AND finance.id<>c."payerUserId" AND finance.id<>merchant.id
 AND (finance.role='SUPER_ADMIN' OR (finance.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=finance.id AND "regionId"=o."regionId")))
 AND t."intentId"=c."intentId" AND t.flow=c.flow AND t."amountPiasters"=c."amountPiasters" AND t."recordedById"=finance.id
 AND t."verificationMethod"='SANDBOX_PROVIDER' AND t."verificationReference"='mock:'||NEW."eventId"
 AND j."createdTransactionId"=txid_current() AND NEW."eventOccurredAt">=consent."acceptedAt"
 AND NEW."claimVersion"=(SELECT max(version) FROM "SandboxFundingClaimEvent" WHERE "claimId"=c.id)) THEN RAISE EXCEPTION 'Atomic exact direct confirmation required'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_confirmation_guard BEFORE INSERT ON "SandboxFundingConfirmation" FOR EACH ROW EXECUTE FUNCTION sandbox_confirmation_guard();
ALTER TABLE "SandboxFundingClaimEvent" DROP CONSTRAINT sandbox_claim_state;
ALTER TABLE "SandboxFundingClaimEvent" ADD CONSTRAINT sandbox_claim_state CHECK (version BETWEEN 1 AND 3 AND state IN ('SUBMITTED','VERIFICATION_PENDING','REJECTED','WITHDRAWN','CONFIRMED'));
CREATE OR REPLACE FUNCTION sandbox_claim_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE claim record; previous record; reviewer record;
BEGIN
 SELECT c.*,o."regionId" INTO claim FROM "SandboxFundingClaim" c JOIN "SandboxFundingIntent" i ON i.id=c."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE c.id=NEW."claimId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim required'; END IF;
 PERFORM sandbox_finance_intent_lock(claim."intentId");
 SELECT * INTO previous FROM "SandboxFundingClaimEvent" WHERE "claimId"=NEW."claimId" ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN
  IF NEW.version<>1 OR NEW.state<>'SUBMITTED' OR NEW."actorId"<>claim."submittedById" THEN RAISE EXCEPTION 'Initial payer submission required'; END IF;
 ELSE
  IF NEW.version<>previous.version+1 OR previous.state IN ('REJECTED','WITHDRAWN','CONFIRMED') OR NEW.state='SUBMITTED' OR (previous.state='VERIFICATION_PENDING' AND NEW.state='VERIFICATION_PENDING') THEN RAISE EXCEPTION 'Stale or invalid claim transition'; END IF;
  SELECT * INTO reviewer FROM "User" WHERE id=NEW."actorId" AND "isActive";
  IF NOT FOUND OR (NEW.state='WITHDRAWN' AND NEW."actorId"<>claim."submittedById") OR (NEW.state<>'WITHDRAWN' AND NOT (reviewer.role='SUPER_ADMIN' OR (reviewer.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=NEW."actorId" AND "regionId"=claim."regionId")))) THEN RAISE EXCEPTION 'Current claim reviewer required'; END IF;
  IF NEW.state='CONFIRMED' AND NOT EXISTS(SELECT 1 FROM "SandboxFundingConfirmation" c JOIN "SandboxFinancialJournal" j ON j."transferId"=c."transferId" WHERE c."claimId"=NEW."claimId" AND c."claimVersion"=previous.version AND c."recordedById"=NEW."actorId" AND j."createdTransactionId"=txid_current()) THEN RAISE EXCEPTION 'Atomic confirmation receipt required'; END IF;
 END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE FUNCTION sandbox_confirmation_complete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaimEvent" WHERE "claimId"=NEW."claimId" AND version=NEW."claimVersion"+1 AND state='CONFIRMED' AND "actorId"=NEW."recordedById") THEN RAISE EXCEPTION 'Atomic confirmed claim event required'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_confirmation_complete AFTER INSERT ON "SandboxFundingConfirmation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_confirmation_complete();
