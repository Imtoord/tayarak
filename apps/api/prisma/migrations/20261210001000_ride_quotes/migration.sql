-- Personal ride (مشوار شخصي), part 1: the ride tariff and the fare quote. See docs/production/PERSONAL_RIDE.md.
-- Only new tables. Nothing about shop orders, delivery quotes, dispatch or the cash ledger changes.
-- Rollback: remove the two new tables, "RideQuote" first. Nothing else refers to them.
-- CreateTable
CREATE TABLE "RideTariff" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "vehicleType" "VehicleType" NOT NULL,
    "version" INTEGER NOT NULL,
    "basePiasters" INTEGER NOT NULL,
    "perStartedKmPiasters" INTEGER NOT NULL,
    "minPiasters" INTEGER NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RideTariff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RideQuote" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "vehicleType" "VehicleType" NOT NULL,
    "tariffId" TEXT NOT NULL,
    "tariffVersion" INTEGER NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "pickupText" TEXT NOT NULL,
    "pickupLat" DECIMAL(10,7) NOT NULL,
    "pickupLng" DECIMAL(10,7) NOT NULL,
    "destinationText" TEXT NOT NULL,
    "destinationLat" DECIMAL(10,7) NOT NULL,
    "destinationLng" DECIMAL(10,7) NOT NULL,
    "routeMeters" INTEGER NOT NULL,
    "routeSeconds" INTEGER NOT NULL,
    "farePiasters" INTEGER NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "commissionPiasters" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "profile" TEXT NOT NULL,
    "isMock" BOOLEAN NOT NULL,
    "consentAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RideQuote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RideTariff_regionId_vehicleType_version_key" ON "RideTariff"("regionId", "vehicleType", "version");

-- CreateIndex
CREATE INDEX "RideQuote_customerId_createdAt_idx" ON "RideQuote"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "RideQuote_expiresAt_idx" ON "RideQuote"("expiresAt");

-- AddForeignKey
ALTER TABLE "RideTariff" ADD CONSTRAINT "RideTariff_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideQuote" ADD CONSTRAINT "RideQuote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideQuote" ADD CONSTRAINT "RideQuote_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideQuote" ADD CONSTRAINT "RideQuote_tariffId_fkey" FOREIGN KEY ("tariffId") REFERENCES "RideTariff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "RideTariff" ADD CONSTRAINT "RideTariff_money_valid" CHECK ("version">0 AND "basePiasters">=0 AND "perStartedKmPiasters">=0 AND "minPiasters">=0 AND "commissionBps" BETWEEN 0 AND 10000);
ALTER TABLE "RideQuote" ADD CONSTRAINT "RideQuote_money_valid" CHECK ("routeMeters">0 AND "routeSeconds">=0 AND "farePiasters">0 AND "commissionPiasters" BETWEEN 0 AND "farePiasters" AND "commissionBps" BETWEEN 0 AND 10000 AND "expiresAt">"createdAt");
ALTER TABLE "RideQuote" ADD CONSTRAINT "RideQuote_points_valid" CHECK ("pickupLat" BETWEEN -90 AND 90 AND "pickupLng" BETWEEN -180 AND 180 AND "destinationLat" BETWEEN -90 AND 90 AND "destinationLng" BETWEEN -180 AND 180);

-- Same rule as PricingRule and DeliveryQuote: a price that was shown never changes afterwards.
CREATE TRIGGER ride_tariff_immutable BEFORE UPDATE ON "RideTariff" FOR EACH ROW EXECUTE FUNCTION protect_logistics_snapshot();
CREATE TRIGGER ride_quote_immutable BEFORE UPDATE ON "RideQuote" FOR EACH ROW EXECUTE FUNCTION protect_logistics_snapshot();
