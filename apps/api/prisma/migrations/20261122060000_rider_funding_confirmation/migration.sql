-- New supported-claim context; previous direct-only function remains for rollback review.
CREATE FUNCTION sandbox_supported_claim_open(claim_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; latest record;
BEGIN
 SELECT "intentId" INTO c FROM "SandboxFundingClaim" WHERE id=claim_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim required'; END IF;
 PERFORM sandbox_finance_intent_lock(c."intentId");
 SELECT claim.*,i.mode,o."customerId",o."regionId" INTO c FROM "SandboxFundingClaim" claim JOIN "SandboxFundingIntent" i ON i.id=claim."intentId"
 JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id JOIN "VendorOrder" v ON v.id=i."vendorOrderId"
 JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId"
 JOIN "User" customer ON customer.id=o."customerId"
 WHERE claim.id=claim_id AND i."isSandbox" AND o."isSandbox" AND o.status IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY')
 AND v.status IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP') AND m.category<>'PHARMACY' AND b."regionId"=o."regionId"
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=v."branchId" AND claim."merchantBranchId"=v."branchId"
 AND customer.role='CUSTOMER' AND customer."isActive"
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND NOT EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=v.id AND (status<>'UNPAID' OR "paidAt" IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=i.id AND "reversalOfId" IS NOT NULL);
 IF NOT FOUND THEN RAISE EXCEPTION 'Financial context changed'; END IF;
 IF c.flow='CUSTOMER_TO_MERCHANT' THEN
  IF c.mode<>'CUSTOMER_DIRECT' OR c."payerUserId"<>c."customerId" OR c."riderId" IS NOT NULL THEN RAISE EXCEPTION 'Exact direct claim required'; END IF;
 ELSE
  IF NOT ((c.flow='RIDER_TO_MERCHANT' AND c.mode IN ('RIDER_COD','PLATFORM_RIDER')) OR (c.flow='CUSTOMER_TO_RIDER' AND c.mode='RIDER_COD' AND c."payerUserId"=c."customerId")) THEN RAISE EXCEPTION 'Unsupported funding claim'; END IF;
  PERFORM id FROM "Rider" WHERE id=c."riderId" FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "DispatchRoute" route ON route.id=a."routeId" JOIN "Rider" r ON r.id=route."riderId" JOIN "User" u ON u.id=r."userId"
   JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id
   WHERE i.id=c."intentId" AND a.active AND r.id=c."riderId" AND r."regionId"=c."regionId" AND u."isActive" AND u.role='RIDER'
   AND (c.flow<>'RIDER_TO_MERCHANT' OR r."userId"=c."payerUserId")) THEN RAISE EXCEPTION 'Exact accepted rider required'; END IF;
 END IF;
 SELECT * INTO latest FROM "SandboxFundingClaimEvent" WHERE "claimId"=claim_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR latest.state NOT IN ('SUBMITTED','VERIFICATION_PENDING') THEN RAISE EXCEPTION 'Open supported claim required'; END IF;
END; $$;
CREATE OR REPLACE FUNCTION sandbox_ack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_supported_claim_open(NEW."claimId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaim" c JOIN "User" u ON u.id=NEW."actorId"
 JOIN "SandboxFundingClaimEvent" e ON e."claimId"=c.id AND e.version=NEW."claimVersion"
 WHERE c.id=NEW."claimId" AND u."isActive" AND u.id<>c."payerUserId"
 AND ((c.flow IN ('CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT') AND u.role='MERCHANT' AND EXISTS(SELECT 1 FROM "BranchMembership" WHERE "userId"=u.id AND "branchId"=c."merchantBranchId"))
 OR (c.flow='CUSTOMER_TO_RIDER' AND u.role='RIDER' AND EXISTS(SELECT 1 FROM "Rider" WHERE id=c."riderId" AND "userId"=u.id)))
 AND e.version=(SELECT max(version) FROM "SandboxFundingClaimEvent" WHERE "claimId"=c.id)) THEN RAISE EXCEPTION 'Independent current payee acknowledgement required'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION sandbox_confirmation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_supported_claim_open(NEW."claimId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaim" c JOIN "SandboxFundingIntent" i ON i.id=c."intentId"
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
 JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "SandboxFundingAcknowledgement" a ON a."claimId"=c.id JOIN "User" merchant ON merchant.id=a."actorId"

 JOIN "User" finance ON finance.id=NEW."recordedById"
 JOIN "SandboxFundingTransfer" t ON t.id=NEW."transferId" JOIN "SandboxFinancialJournal" j ON j."transferId"=t.id
 WHERE c.id=NEW."claimId" AND merchant."isActive" AND ((c.flow IN ('CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT') AND merchant.role='MERCHANT' AND EXISTS(SELECT 1 FROM "BranchMembership" WHERE "userId"=merchant.id AND "branchId"=c."merchantBranchId")) OR (c.flow='CUSTOMER_TO_RIDER' AND merchant.role='RIDER' AND EXISTS(SELECT 1 FROM "Rider" WHERE id=c."riderId" AND "userId"=merchant.id))) AND finance."isActive"
 AND finance.id<>c."payerUserId" AND finance.id<>merchant.id
 AND (finance.role='SUPER_ADMIN' OR (finance.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=finance.id AND "regionId"=o."regionId")))
 AND t."intentId"=c."intentId" AND t.flow=c.flow AND t."amountPiasters"=c."amountPiasters" AND t."recordedById"=finance.id
 AND t."verificationMethod"='SANDBOX_PROVIDER' AND t."verificationReference"='mock:'||NEW."eventId"
 AND j."createdTransactionId"=txid_current() AND NEW."eventOccurredAt">=consent."acceptedAt"
 AND NEW."claimVersion"=(SELECT max(version) FROM "SandboxFundingClaimEvent" WHERE "claimId"=c.id)) THEN RAISE EXCEPTION 'Atomic exact direct confirmation required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingClaim" WHERE id=NEW."claimId" AND flow='CUSTOMER_TO_RIDER') AND
 (SELECT COALESCE(sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" WHEN c.flow IN ('CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER') THEN -c."amountPiasters" ELSE 0 END),0)
 FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id
 WHERE c."intentId"=(SELECT "intentId" FROM "SandboxFundingClaim" WHERE id=NEW."claimId") AND c."riderId"=(SELECT "riderId" FROM "SandboxFundingClaim" WHERE id=NEW."claimId")) < (SELECT "amountPiasters" FROM "SandboxFundingClaim" WHERE id=NEW."claimId") THEN RAISE EXCEPTION 'Exact canonical rider advance required'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE FUNCTION sandbox_funded_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW."routeId",NEW."orderId") IS NOT DISTINCT FROM (OLD."routeId",OLD."orderId") THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t JOIN "SandboxFundingIntent" i ON i.id=t."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=OLD."orderId" AND t.flow='RIDER_TO_MERCHANT') THEN RAISE EXCEPTION 'Funded rider assignment requires custody review'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_funded_assignment_guard BEFORE UPDATE OR DELETE ON "DispatchAssignment" FOR EACH ROW EXECUTE FUNCTION sandbox_funded_assignment_guard();
CREATE FUNCTION sandbox_funded_route_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."riderId" IS DISTINCT FROM OLD."riderId" AND EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id JOIN "SandboxFundingTransfer" t ON t."intentId"=i.id WHERE a."routeId"=OLD.id AND t.flow='RIDER_TO_MERCHANT') THEN RAISE EXCEPTION 'Funded route owner is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_funded_route_guard BEFORE UPDATE ON "DispatchRoute" FOR EACH ROW EXECUTE FUNCTION sandbox_funded_route_guard();
CREATE FUNCTION sandbox_funded_rider_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW."userId") IS DISTINCT FROM (OLD.id,OLD."userId") AND (EXISTS(SELECT 1 FROM "SandboxFundingClaim" WHERE "riderId"=OLD.id) OR EXISTS(SELECT 1 FROM "DispatchRoute" r JOIN "DispatchAssignment" a ON a."routeId"=r.id JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id JOIN "SandboxFundingTransfer" t ON t."intentId"=i.id WHERE r."riderId"=OLD.id AND t.flow='RIDER_TO_MERCHANT')) THEN RAISE EXCEPTION 'Financial rider identity is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_funded_rider_identity BEFORE UPDATE ON "Rider" FOR EACH ROW EXECUTE FUNCTION sandbox_funded_rider_identity();
CREATE FUNCTION sandbox_rider_money_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 PERFORM r.id FROM "Rider" r WHERE r.id IN (
 SELECT c."riderId" FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=NEW."intentId" AND c."riderId" IS NOT NULL
 UNION SELECT route."riderId" FROM "DispatchRoute" route JOIN "DispatchAssignment" a ON a."routeId"=route.id JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id WHERE i.id=NEW."intentId") ORDER BY r.id FOR UPDATE;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_transfer_rider_money_lock BEFORE INSERT ON "SandboxFundingTransfer" FOR EACH ROW WHEN (NEW.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER')) EXECUTE FUNCTION sandbox_rider_money_lock();
CREATE TRIGGER sandbox_journal_rider_money_lock BEFORE INSERT ON "SandboxFinancialJournal" FOR EACH ROW WHEN (NEW."reversalOfId" IS NOT NULL) EXECUTE FUNCTION sandbox_rider_money_lock();
