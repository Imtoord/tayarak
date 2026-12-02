-- CreateTable
CREATE TABLE "SandboxFundingConsent" (
    "intentId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "merchantBranchId" TEXT NOT NULL,
    "rail" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxFundingConsent_pkey" PRIMARY KEY ("intentId")
);

-- AddForeignKey
ALTER TABLE "SandboxFundingConsent" ADD CONSTRAINT "SandboxFundingConsent_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "SandboxFundingIntent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingConsent" ADD CONSTRAINT "SandboxFundingConsent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingConsent" ADD CONSTRAINT "SandboxFundingConsent_merchantBranchId_fkey" FOREIGN KEY ("merchantBranchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION sandbox_funding_consent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 IF NEW."termsVersion"<>'SANDBOX_GOODS_V1' OR NOT EXISTS (
  SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
  JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
  JOIN "User" customer ON customer.id=o."customerId"
  WHERE i.id=NEW."intentId" AND customer.id=NEW."customerId" AND customer.role='CUSTOMER' AND customer."isActive"
  AND b.id=NEW."merchantBranchId" AND b."isActive" AND merchant."isActive" AND merchant.category<>'PHARMACY'
  AND b."regionId"=o."regionId" AND i."orderVersion"=o.version
  AND ((i.mode='RIDER_COD' AND NEW.rail='CASH_ON_DELIVERY') OR (i.mode='CUSTOMER_DIRECT' AND NEW.rail='SANDBOX_MANUAL') OR (i.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') AND NEW.rail='SANDBOX_PSP'))
 ) THEN RAISE EXCEPTION 'Current customer and exact sandbox funding consent required'; END IF;
 NEW."acceptedAt"=statement_timestamp();
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_funding_consent_guard BEFORE INSERT ON "SandboxFundingConsent" FOR EACH ROW EXECUTE FUNCTION sandbox_funding_consent_guard();
CREATE TRIGGER sandbox_funding_consent_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingConsent" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_transfer_customer_consent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingConsent" WHERE "intentId"=NEW."intentId") THEN RAISE EXCEPTION 'Customer funding consent required before verified facts'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_transfer_customer_consent BEFORE INSERT ON "SandboxFundingTransfer" FOR EACH ROW EXECUTE FUNCTION sandbox_transfer_customer_consent();
