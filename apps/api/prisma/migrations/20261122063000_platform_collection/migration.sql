CREATE OR REPLACE FUNCTION sandbox_supported_claim_open(claim_id text) RETURNS void LANGUAGE plpgsql AS $$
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
 ELSIF c.flow='CUSTOMER_TO_PLATFORM' THEN
  IF c.mode NOT IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') OR c."payerUserId"<>c."customerId" OR c."riderId" IS NOT NULL THEN RAISE EXCEPTION 'Exact platform collection required'; END IF;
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
 OR (c.flow='CUSTOMER_TO_RIDER' AND u.role='RIDER' AND EXISTS(SELECT 1 FROM "Rider" WHERE id=c."riderId" AND "userId"=u.id))
 OR (c.flow='CUSTOMER_TO_PLATFORM' AND (u.role='SUPER_ADMIN' OR (u.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" g JOIN "SandboxFundingIntent" i ON i.id=c."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE g."userId"=u.id AND g."regionId"=o."regionId")))))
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
 WHERE c.id=NEW."claimId" AND merchant."isActive" AND ((c.flow IN ('CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT') AND merchant.role='MERCHANT' AND EXISTS(SELECT 1 FROM "BranchMembership" WHERE "userId"=merchant.id AND "branchId"=c."merchantBranchId")) OR (c.flow='CUSTOMER_TO_RIDER' AND merchant.role='RIDER' AND EXISTS(SELECT 1 FROM "Rider" WHERE id=c."riderId" AND "userId"=merchant.id)) OR (c.flow='CUSTOMER_TO_PLATFORM' AND (merchant.role='SUPER_ADMIN' OR (merchant.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=merchant.id AND "regionId"=o."regionId"))))) AND finance."isActive"
 AND finance.id<>c."payerUserId" AND finance.id<>merchant.id
 AND (finance.role='SUPER_ADMIN' OR (finance.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=finance.id AND "regionId"=o."regionId")))
 AND t."intentId"=c."intentId" AND t.flow=c.flow AND t."amountPiasters"=c."amountPiasters" AND t."recordedById"=finance.id
 AND t."verificationMethod"='SANDBOX_PROVIDER' AND t."verificationReference"='mock:'||NEW."eventId"
 AND j."createdTransactionId"=txid_current() AND NEW."eventOccurredAt">=consent."acceptedAt"
 AND NEW."claimVersion"=(SELECT max(version) FROM "SandboxFundingClaimEvent" WHERE "claimId"=c.id)) THEN RAISE EXCEPTION 'Atomic exact supported confirmation required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingClaim" WHERE id=NEW."claimId" AND flow='CUSTOMER_TO_RIDER') AND
 (SELECT COALESCE(sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" WHEN c.flow IN ('CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER') THEN -c."amountPiasters" ELSE 0 END),0)
 FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id
 WHERE c."intentId"=(SELECT "intentId" FROM "SandboxFundingClaim" WHERE id=NEW."claimId") AND c."riderId"=(SELECT "riderId" FROM "SandboxFundingClaim" WHERE id=NEW."claimId")) < (SELECT "amountPiasters" FROM "SandboxFundingClaim" WHERE id=NEW."claimId") THEN RAISE EXCEPTION 'Exact canonical rider advance required'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
