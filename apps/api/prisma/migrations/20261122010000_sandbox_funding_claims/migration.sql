-- CreateTable
CREATE TABLE "SandboxFundingClaim" (
    "id" TEXT NOT NULL,
    "intentId" TEXT NOT NULL,
    "submittedById" TEXT NOT NULL,
    "payerUserId" TEXT NOT NULL,
    "merchantBranchId" TEXT NOT NULL,
    "riderId" TEXT,
    "flow" TEXT NOT NULL,
    "amountPiasters" INTEGER NOT NULL,
    "evidenceDigest" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxFundingClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SandboxFundingClaimEvent" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxFundingClaimEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SandboxFundingClaim_evidenceDigest_key" ON "SandboxFundingClaim"("evidenceDigest");

-- CreateIndex
CREATE INDEX "SandboxFundingClaim_intentId_createdAt_id_idx" ON "SandboxFundingClaim"("intentId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "SandboxFundingClaim_submittedById_createdAt_idx" ON "SandboxFundingClaim"("submittedById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SandboxFundingClaimEvent_claimId_version_key" ON "SandboxFundingClaimEvent"("claimId", "version");

-- AddForeignKey
ALTER TABLE "SandboxFundingClaim" ADD CONSTRAINT "SandboxFundingClaim_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "SandboxFundingIntent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingClaim" ADD CONSTRAINT "SandboxFundingClaim_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingClaimEvent" ADD CONSTRAINT "SandboxFundingClaimEvent_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "SandboxFundingClaim"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingClaimEvent" ADD CONSTRAINT "SandboxFundingClaimEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SandboxFundingClaim" ADD CONSTRAINT sandbox_claim_values CHECK ("amountPiasters">0 AND "payerUserId"="submittedById" AND "evidenceDigest" ~ '^[a-f0-9]{64}$');
ALTER TABLE "SandboxFundingClaimEvent" ADD CONSTRAINT sandbox_claim_state CHECK (version BETWEEN 1 AND 3 AND state IN ('SUBMITTED','VERIFICATION_PENDING','REJECTED','WITHDRAWN'));
CREATE TRIGGER sandbox_claim_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingClaim" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE TRIGGER sandbox_claim_event_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingClaimEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_claim_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE scope record;
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 SELECT i.mode,i."expectedPiasters",v."branchId",o."customerId",o."regionId",b."regionId" AS branch_region,u.role INTO scope
 FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
 JOIN "User" u ON u.id=NEW."submittedById" AND u."isActive" WHERE i.id=NEW."intentId" AND merchant.category<>'PHARMACY';
 IF NOT FOUND OR scope."branchId"<>NEW."merchantBranchId" OR scope."regionId"<>scope.branch_region OR NEW."amountPiasters">scope."expectedPiasters" THEN RAISE EXCEPTION 'Exact sandbox claim scope required'; END IF;
 IF NOT ((scope.mode IN ('RIDER_COD','PLATFORM_RIDER') AND NEW.flow='RIDER_TO_MERCHANT' AND scope.role='RIDER') OR
 (scope.mode='RIDER_COD' AND NEW.flow='CUSTOMER_TO_RIDER' AND scope.role='CUSTOMER' AND scope."customerId"=NEW."submittedById") OR
 (scope.mode='CUSTOMER_DIRECT' AND NEW.flow='CUSTOMER_TO_MERCHANT' AND scope.role='CUSTOMER' AND scope."customerId"=NEW."submittedById") OR
 (scope.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') AND NEW.flow='CUSTOMER_TO_PLATFORM' AND scope.role='CUSTOMER' AND scope."customerId"=NEW."submittedById")) THEN RAISE EXCEPTION 'Payer cannot submit this direction'; END IF;
 IF NEW.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER') THEN
  IF NEW."riderId" IS NULL OR NOT EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "DispatchRoute" route ON route.id=a."routeId" JOIN "Rider" r ON r.id=route."riderId" JOIN "User" rider_user ON rider_user.id=r."userId" JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id WHERE i.id=NEW."intentId" AND a.active AND r.id=NEW."riderId" AND r."regionId"=scope."regionId" AND rider_user."isActive" AND rider_user.role='RIDER' AND (scope.role<>'RIDER' OR r."userId"=NEW."submittedById")) THEN RAISE EXCEPTION 'Current accepted rider required'; END IF;
 ELSIF NEW."riderId" IS NOT NULL THEN RAISE EXCEPTION 'Unexpected rider identity'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_claim_guard BEFORE INSERT ON "SandboxFundingClaim" FOR EACH ROW EXECUTE FUNCTION sandbox_claim_guard();
CREATE FUNCTION sandbox_claim_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE claim record; previous record; reviewer record;
BEGIN
 SELECT c.*,o."regionId" INTO claim FROM "SandboxFundingClaim" c JOIN "SandboxFundingIntent" i ON i.id=c."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE c.id=NEW."claimId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim required'; END IF;
 PERFORM sandbox_finance_intent_lock(claim."intentId");
 SELECT * INTO previous FROM "SandboxFundingClaimEvent" WHERE "claimId"=NEW."claimId" ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN
  IF NEW.version<>1 OR NEW.state<>'SUBMITTED' OR NEW."actorId"<>claim."submittedById" THEN RAISE EXCEPTION 'Initial payer submission required'; END IF;
 ELSE
  IF NEW.version<>previous.version+1 OR previous.state IN ('REJECTED','WITHDRAWN') OR NEW.state='SUBMITTED' OR (previous.state='VERIFICATION_PENDING' AND NEW.state='VERIFICATION_PENDING') THEN RAISE EXCEPTION 'Stale or invalid claim transition'; END IF;
  SELECT * INTO reviewer FROM "User" WHERE id=NEW."actorId" AND "isActive";
  IF NOT FOUND OR (NEW.state='WITHDRAWN' AND NEW."actorId"<>claim."submittedById") OR (NEW.state<>'WITHDRAWN' AND NOT (reviewer.role='SUPER_ADMIN' OR (reviewer.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=NEW."actorId" AND "regionId"=claim."regionId")))) THEN RAISE EXCEPTION 'Current claim reviewer required'; END IF;
 END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_claim_event_guard BEFORE INSERT ON "SandboxFundingClaimEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_claim_event_guard();
CREATE FUNCTION sandbox_claim_initial_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NOT EXISTS(SELECT 1 FROM "SandboxFundingClaimEvent" WHERE "claimId"=NEW.id AND version=1 AND state='SUBMITTED') THEN RAISE EXCEPTION 'Atomic claim state required'; END IF; RETURN NULL; END; $$;
CREATE CONSTRAINT TRIGGER sandbox_claim_initial_event AFTER INSERT ON "SandboxFundingClaim" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_claim_initial_event();
