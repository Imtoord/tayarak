-- Phase 3: additive pricing, consent and shared dispatch routes.
BEGIN;

-- CreateEnum
CREATE TYPE "DispatchJobState" AS ENUM ('SINGLE', 'GROUP', 'ADMIN', 'ASSIGNED', 'FROZEN');

-- CreateEnum
CREATE TYPE "DispatchOfferState" AS ENUM ('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'REVOKED');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveryBy" TIMESTAMPTZ(3),
ADD COLUMN     "locationConsentAt" TIMESTAMPTZ(3),
ADD COLUMN     "quoteId" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "cargoClassSnapshot" TEXT,
ADD COLUMN     "volumeCm3Snapshot" INTEGER,
ADD COLUMN     "weightGramsSnapshot" INTEGER;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "cargoClass" TEXT,
ADD COLUMN     "volumeCm3" INTEGER,
ADD COLUMN     "weightGrams" INTEGER;

-- AlterTable
ALTER TABLE "Rider" ADD COLUMN     "capacityVolumeCm3" INTEGER,
ADD COLUMN     "capacityWeightGrams" INTEGER,
ADD COLUMN     "cargoClasses" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "cashLimitPiasters" INTEGER,
ADD COLUMN     "latitude" DECIMAL(10,7),
ADD COLUMN     "locationAt" TIMESTAMPTZ(3),
ADD COLUMN     "locationConsentAt" TIMESTAMPTZ(3),
ADD COLUMN     "longitude" DECIMAL(10,7),
ADD COLUMN     "maxOrdersOverride" INTEGER,
ADD COLUMN     "online" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "operationVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "VendorBranch" ADD COLUMN     "readyInSeconds" INTEGER;

-- AlterTable
ALTER TABLE "VendorOrder" ADD COLUMN     "expectedReadyAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "VehiclePolicy" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "vehicleType" "VehicleType" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "maxOrders" INTEGER NOT NULL,
    "maxWeightGrams" INTEGER NOT NULL,
    "maxVolumeCm3" INTEGER NOT NULL,
    "cargoClasses" TEXT[],
    "incompatibleCargoPairs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "maxCashPiasters" INTEGER NOT NULL,
    "maxDetourSeconds" INTEGER NOT NULL,
    "maxDetourBps" INTEGER NOT NULL,
    "maxReadyWaitSeconds" INTEGER NOT NULL,
    "maxDeliverySeconds" INTEGER NOT NULL,
    "offerTtlSeconds" INTEGER NOT NULL,
    "groupSize" INTEGER NOT NULL,
    "quoteTtlSeconds" INTEGER NOT NULL,
    "locationMaxAgeSeconds" INTEGER NOT NULL,
    "routeMaxAgeSeconds" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "VehiclePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryQuote" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "cartVersion" INTEGER NOT NULL,
    "regionId" TEXT NOT NULL,
    "vehicleType" "VehicleType" NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "tariffId" TEXT NOT NULL,
    "tariffVersion" INTEGER NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "routeMeters" INTEGER NOT NULL,
    "routeSeconds" INTEGER NOT NULL,
    "feePiasters" INTEGER NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "commissionPiasters" INTEGER NOT NULL,
    "productsPiasters" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "provider" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "isMock" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DeliveryQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchJob" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "state" "DispatchJobState" NOT NULL DEFAULT 'SINGLE',
    "version" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DispatchJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchOffer" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "riderId" TEXT NOT NULL,
    "state" "DispatchOfferState" NOT NULL DEFAULT 'OFFERED',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "scoreSeconds" INTEGER NOT NULL,
    "routeVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DispatchOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchRoute" (
    "id" TEXT NOT NULL,
    "riderId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "isFrozen" BOOLEAN NOT NULL DEFAULT false,
    "plan" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DispatchRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchAssignment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DispatchAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchEvent" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DispatchEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VehiclePolicy_regionId_vehicleType_key" ON "VehiclePolicy"("regionId", "vehicleType");

-- CreateIndex
CREATE INDEX "DeliveryQuote_customerId_createdAt_idx" ON "DeliveryQuote"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DispatchJob_orderId_key" ON "DispatchJob"("orderId");

-- CreateIndex
CREATE INDEX "DispatchJob_state_updatedAt_idx" ON "DispatchJob"("state", "updatedAt");

-- CreateIndex
CREATE INDEX "DispatchOffer_riderId_state_idx" ON "DispatchOffer"("riderId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "DispatchOffer_jobId_riderId_key" ON "DispatchOffer"("jobId", "riderId");

-- CreateIndex
CREATE UNIQUE INDEX "DispatchRoute_riderId_key" ON "DispatchRoute"("riderId");

-- CreateIndex
CREATE UNIQUE INDEX "DispatchAssignment_orderId_key" ON "DispatchAssignment"("orderId");

-- CreateIndex
CREATE INDEX "DispatchAssignment_routeId_active_idx" ON "DispatchAssignment"("routeId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Order_quoteId_key" ON "Order"("quoteId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "DeliveryQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehiclePolicy" ADD CONSTRAINT "VehiclePolicy_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryQuote" ADD CONSTRAINT "DeliveryQuote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryQuote" ADD CONSTRAINT "DeliveryQuote_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryQuote" ADD CONSTRAINT "DeliveryQuote_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryQuote" ADD CONSTRAINT "DeliveryQuote_tariffId_fkey" FOREIGN KEY ("tariffId") REFERENCES "PricingRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchJob" ADD CONSTRAINT "DispatchJob_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchJob" ADD CONSTRAINT "DispatchJob_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchOffer" ADD CONSTRAINT "DispatchOffer_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "DispatchJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchOffer" ADD CONSTRAINT "DispatchOffer_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchRoute" ADD CONSTRAINT "DispatchRoute_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchAssignment" ADD CONSTRAINT "DispatchAssignment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchAssignment" ADD CONSTRAINT "DispatchAssignment_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "DispatchRoute"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchEvent" ADD CONSTRAINT "DispatchEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "DispatchJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Product" ADD CONSTRAINT "Product_cargo_valid" CHECK (("weightGrams" IS NULL OR "weightGrams" > 0) AND ("volumeCm3" IS NULL OR "volumeCm3" > 0));
ALTER TABLE "VehiclePolicy" ADD CONSTRAINT "VehiclePolicy_limits_valid" CHECK ("maxOrders">0 AND "maxWeightGrams">0 AND "maxVolumeCm3">0 AND "maxCashPiasters">=0 AND "maxDetourSeconds">=0 AND "maxDetourBps" BETWEEN 0 AND 10000 AND "maxReadyWaitSeconds">=0 AND "maxDeliverySeconds">0 AND "offerTtlSeconds" BETWEEN 1 AND 300 AND "quoteTtlSeconds" BETWEEN 1 AND 300 AND "groupSize" BETWEEN 1 AND 10 AND "locationMaxAgeSeconds" BETWEEN 1 AND 300 AND "routeMaxAgeSeconds" BETWEEN 1 AND 300);
ALTER TABLE "Rider" ADD CONSTRAINT "Rider_operations_valid" CHECK ((NOT "online" OR "locationConsentAt" IS NOT NULL) AND (("latitude" IS NULL)=("longitude" IS NULL)) AND ("latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180 AND "locationConsentAt" IS NOT NULL)) AND ("maxOrdersOverride" IS NULL OR "maxOrdersOverride">0) AND ("capacityWeightGrams" IS NULL OR "capacityWeightGrams">0) AND ("capacityVolumeCm3" IS NULL OR "capacityVolumeCm3">0) AND ("cashLimitPiasters" IS NULL OR "cashLimitPiasters">=0));
ALTER TABLE "PricingRule" ADD CONSTRAINT "PricingRule_money_valid" CHECK ("basePiasters">=0 AND "perStartedKmPiasters">=0 AND "extraPickupPiasters">=0 AND "minPiasters">=0 AND "commissionBps" BETWEEN 0 AND 10000);
ALTER TABLE "DeliveryQuote" ADD CONSTRAINT "DeliveryQuote_money_valid" CHECK ("routeMeters">=0 AND "routeSeconds">=0 AND "feePiasters">=0 AND "commissionPiasters" BETWEEN 0 AND "feePiasters" AND "commissionBps" BETWEEN 0 AND 10000 AND "productsPiasters">=0 AND "expiresAt">"createdAt");

CREATE FUNCTION protect_logistics_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Pricing and quote snapshots are immutable' USING ERRCODE='23514'; END;
$$;
CREATE TRIGGER pricing_rule_immutable BEFORE UPDATE ON "PricingRule" FOR EACH ROW EXECUTE FUNCTION protect_logistics_snapshot();
CREATE TRIGGER delivery_quote_immutable BEFORE UPDATE ON "DeliveryQuote" FOR EACH ROW EXECUTE FUNCTION protect_logistics_snapshot();

CREATE OR REPLACE FUNCTION protect_order_item_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."vendorOrderId",NEW."productNameSnapshot",NEW."qty",NEW."unitPricePiasters",NEW."totalPiasters",NEW."weightGramsSnapshot",NEW."volumeCm3Snapshot",NEW."cargoClassSnapshot")
     IS DISTINCT FROM ROW(OLD."vendorOrderId",OLD."productNameSnapshot",OLD."qty",OLD."unitPricePiasters",OLD."totalPiasters",OLD."weightGramsSnapshot",OLD."volumeCm3Snapshot",OLD."cargoClassSnapshot")
     OR (NEW."productId" IS NOT NULL AND NEW."productId" IS DISTINCT FROM OLD."productId") THEN
    RAISE EXCEPTION 'Order item snapshots are immutable' USING ERRCODE='23514';
  END IF; RETURN NEW;
END;
$$;
CREATE FUNCTION protect_quoted_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."quoteId" IS NOT NULL AND ROW(NEW."quoteId",NEW."customerId",NEW."regionId",NEW."destinationText",NEW."destinationLat",NEW."destinationLng",NEW."productsTotalPiasters",NEW."deliveryFeePiasters",NEW."chosenVehicleType",NEW."routeMeters",NEW."pricingRuleVersion",NEW."commissionBpsSnapshot",NEW."commissionPiasters",NEW."deliveryBy",NEW."locationConsentAt")
    IS DISTINCT FROM ROW(OLD."quoteId",OLD."customerId",OLD."regionId",OLD."destinationText",OLD."destinationLat",OLD."destinationLng",OLD."productsTotalPiasters",OLD."deliveryFeePiasters",OLD."chosenVehicleType",OLD."routeMeters",OLD."pricingRuleVersion",OLD."commissionBpsSnapshot",OLD."commissionPiasters",OLD."deliveryBy",OLD."locationConsentAt") THEN
    RAISE EXCEPTION 'Quoted order money and route snapshots are immutable' USING ERRCODE='23514';
  END IF; RETURN NEW;
END;
$$;
CREATE TRIGGER quoted_order_immutable BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION protect_quoted_order();
COMMIT;
