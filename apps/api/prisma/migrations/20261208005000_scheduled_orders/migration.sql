-- Directive F10.7: scheduled orders. The business parameters are owner decision D15 (docs/production/SCHEDULED_ORDERS.md).
-- An order without "scheduledFor" behaves exactly as before.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "dispatchAt" TIMESTAMPTZ(3),
ADD COLUMN     "scheduleIssue" TEXT,
ADD COLUMN     "scheduledFor" TIMESTAMPTZ(3),
ADD COLUMN     "slotHeld" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stockReserved" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "ScheduledSlot" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "taken" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ScheduledSlot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScheduledSlot_regionId_startsAt_key" ON "ScheduledSlot"("regionId", "startsAt");

-- CreateIndex
CREATE INDEX "Order_dispatchAt_idx" ON "Order"("dispatchAt");

-- CreateIndex
CREATE INDEX "Order_regionId_scheduledFor_idx" ON "Order"("regionId", "scheduledFor");

-- AddForeignKey
ALTER TABLE "ScheduledSlot" ADD CONSTRAINT "ScheduledSlot_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ScheduledSlot" ADD CONSTRAINT "ScheduledSlot_taken_valid" CHECK ("taken" >= 0);

-- A scheduled order has both instants, its dispatch never starts after its slot, and only a scheduled order holds a
-- slot or waits for its goods.
ALTER TABLE "Order" ADD CONSTRAINT "Order_schedule_valid" CHECK (
  ("scheduledFor" IS NULL) = ("dispatchAt" IS NULL)
  AND ("dispatchAt" IS NULL OR "dispatchAt" <= "scheduledFor")
  AND (NOT "slotHeld" OR "scheduledFor" IS NOT NULL)
  AND ("stockReserved" OR "scheduledFor" IS NOT NULL)
  AND ("scheduleIssue" IS NULL OR "scheduleIssue" IN ('STOCK_UNAVAILABLE'))
);

-- A cancelled scheduled order gives its place back, whatever path cancelled it (shop refusal, customer or staff
-- cancellation, sandbox recovery), and only once: the flag is cleared in the same row update.
CREATE FUNCTION tayarak_release_scheduled_slot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'CANCELLED' AND OLD."status" IS DISTINCT FROM 'CANCELLED' AND OLD."slotHeld" THEN
    UPDATE "ScheduledSlot" SET "taken" = "taken" - 1, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "regionId" = OLD."regionId" AND "startsAt" = OLD."scheduledFor" AND "taken" > 0;
    NEW."slotHeld" := false;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "Order_release_scheduled_slot" BEFORE UPDATE OF "status" ON "Order" FOR EACH ROW EXECUTE FUNCTION tayarak_release_scheduled_slot();

-- Quoted orders keep their money and route snapshot. The one exception: a customer moving a scheduled order to another
-- slot before it starts moves its delivery deadline by the same amount (the slot changes in the same update).
CREATE OR REPLACE FUNCTION protect_quoted_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."quoteId" IS NOT NULL AND ROW(NEW."quoteId",NEW."customerId",NEW."regionId",NEW."destinationText",NEW."destinationLat",NEW."destinationLng",NEW."productsTotalPiasters",NEW."deliveryFeePiasters",NEW."chosenVehicleType",NEW."routeMeters",NEW."pricingRuleVersion",NEW."commissionBpsSnapshot",NEW."commissionPiasters",NEW."locationConsentAt")
    IS DISTINCT FROM ROW(OLD."quoteId",OLD."customerId",OLD."regionId",OLD."destinationText",OLD."destinationLat",OLD."destinationLng",OLD."productsTotalPiasters",OLD."deliveryFeePiasters",OLD."chosenVehicleType",OLD."routeMeters",OLD."pricingRuleVersion",OLD."commissionBpsSnapshot",OLD."commissionPiasters",OLD."locationConsentAt") THEN
    RAISE EXCEPTION 'Quoted order money and route snapshots are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD."quoteId" IS NOT NULL AND NEW."deliveryBy" IS DISTINCT FROM OLD."deliveryBy" AND NOT (
    OLD."scheduledFor" IS NOT NULL AND NEW."scheduledFor" IS NOT NULL AND NEW."scheduledFor" <> OLD."scheduledFor"
    AND NEW."deliveryBy" - OLD."deliveryBy" = NEW."scheduledFor" - OLD."scheduledFor") THEN
    RAISE EXCEPTION 'Quoted order money and route snapshots are immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
