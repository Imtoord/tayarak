-- Personal ride (مشوار شخصي), part 2: the ride itself, its offers to Riders and its history.
-- See docs/production/PERSONAL_RIDE.md. Only new tables, plus one guard on "Order" that fires only for an order that
-- has a ride. No column of an existing table changes, and no shop order is touched.
-- Rollback: remove trigger ride_order_guard from "Order", then the tables "RideEvent", "RideOffer" and "Ride",
-- the three functions below and the two enum types. The ride orders themselves stay as ordinary closed orders.
-- CreateEnum
CREATE TYPE "RideStage" AS ENUM ('SEARCHING', 'ASSIGNED', 'ARRIVED', 'STARTED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RideOfferState" AS ENUM ('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'REVOKED', 'RELEASED');


-- CreateTable
CREATE TABLE "Ride" (
    "orderId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "stage" "RideStage" NOT NULL DEFAULT 'SEARCHING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "pickupText" TEXT NOT NULL,
    "pickupLat" DECIMAL(10,7) NOT NULL,
    "pickupLng" DECIMAL(10,7) NOT NULL,
    "farePiasters" INTEGER NOT NULL,
    "commissionPiasters" INTEGER NOT NULL,
    "startCode" TEXT NOT NULL,
    "riderId" TEXT,
    "searchNo" INTEGER NOT NULL DEFAULT 1,
    "searchRound" INTEGER NOT NULL DEFAULT 0,
    "searchStartedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMPTZ(3),
    "arrivedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelledBy" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Ride_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "RideOffer" (
    "id" TEXT NOT NULL,
    "rideId" TEXT NOT NULL,
    "riderId" TEXT NOT NULL,
    "state" "RideOfferState" NOT NULL DEFAULT 'OFFERED',
    "searchNo" INTEGER NOT NULL,
    "byStaff" BOOLEAN NOT NULL DEFAULT false,
    "pickupMeters" INTEGER NOT NULL,
    "pickupSeconds" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RideOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RideEvent" (
    "id" TEXT NOT NULL,
    "rideId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RideEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Ride_quoteId_key" ON "Ride"("quoteId");

-- CreateIndex
CREATE INDEX "Ride_stage_updatedAt_idx" ON "Ride"("stage", "updatedAt");

-- CreateIndex
CREATE INDEX "Ride_riderId_stage_idx" ON "Ride"("riderId", "stage");

-- CreateIndex
CREATE INDEX "Ride_customerId_createdAt_idx" ON "Ride"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "RideOffer_rideId_state_idx" ON "RideOffer"("rideId", "state");

-- CreateIndex
CREATE INDEX "RideOffer_riderId_state_expiresAt_idx" ON "RideOffer"("riderId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "RideEvent_rideId_createdAt_idx" ON "RideEvent"("rideId", "createdAt");

-- AddForeignKey
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "RideQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideOffer" ADD CONSTRAINT "RideOffer_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "Ride"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideOffer" ADD CONSTRAINT "RideOffer_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideEvent" ADD CONSTRAINT "RideEvent_rideId_fkey" FOREIGN KEY ("rideId") REFERENCES "Ride"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "Ride" ADD CONSTRAINT "Ride_valid" CHECK ("farePiasters">0 AND "commissionPiasters" BETWEEN 0 AND "farePiasters" AND "startCode" ~ '^[0-9]{4}$'
  AND "version">=0 AND "searchNo">=1 AND "searchRound" BETWEEN 0 AND 3 AND "pickupLat" BETWEEN -90 AND 90 AND "pickupLng" BETWEEN -180 AND 180);
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_stage_valid" CHECK ((
    ("stage"='SEARCHING' AND "riderId" IS NULL)
    OR ("stage" IN ('ASSIGNED','ARRIVED','STARTED','COMPLETED') AND "riderId" IS NOT NULL AND "acceptedAt" IS NOT NULL)
    OR ("stage"='CANCELLED' AND "cancelledAt" IS NOT NULL AND "cancelledBy" IN ('CUSTOMER','RIDER','STAFF','SYSTEM') AND "cancelReason" IS NOT NULL))
  AND (("stage"='COMPLETED') = ("completedAt" IS NOT NULL))
  AND (("stage"='CANCELLED') = ("cancelledAt" IS NOT NULL))
  AND ("stage" NOT IN ('ARRIVED','STARTED','COMPLETED') OR "arrivedAt" IS NOT NULL)
  AND ("stage" NOT IN ('STARTED','COMPLETED') OR "startedAt" IS NOT NULL));
ALTER TABLE "RideOffer" ADD CONSTRAINT "RideOffer_valid" CHECK ("pickupMeters">=0 AND "pickupSeconds">=0 AND "searchNo">=1 AND "expiresAt">"createdAt");

-- One open ride per customer, one ride in hand per Rider, one open offer of a ride per Rider: PostgreSQL decides races.
CREATE UNIQUE INDEX "Ride_one_open_per_customer" ON "Ride"("customerId") WHERE "stage" NOT IN ('COMPLETED','CANCELLED');
CREATE UNIQUE INDEX "Ride_one_in_hand_per_rider" ON "Ride"("riderId") WHERE "riderId" IS NOT NULL AND "stage" IN ('ASSIGNED','ARRIVED','STARTED');
CREATE UNIQUE INDEX "RideOffer_one_open" ON "RideOffer"("rideId","riderId") WHERE "state"='OFFERED';

-- A ride is made only for a real order of the same customer that carries the same fare and commission and no shop part.
CREATE FUNCTION ride_insert_valid() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."stage" <> 'SEARCHING' OR NEW."version" <> 0 THEN RAISE EXCEPTION 'A ride starts by searching for a Rider' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Order" o JOIN "RideQuote" q ON q.id = NEW."quoteId"
      WHERE o.id = NEW."orderId" AND NOT o."isSandbox" AND o."quoteId" IS NULL AND o."customerId" = NEW."customerId" AND q."customerId" = NEW."customerId" AND q."regionId" = o."regionId"
        AND o."productsTotalPiasters" = 0 AND o."deliveryFeePiasters" = NEW."farePiasters" AND o."commissionPiasters" = NEW."commissionPiasters"
        AND q."farePiasters" = NEW."farePiasters" AND q."commissionPiasters" = NEW."commissionPiasters" AND NOT q."isMock"
        AND NOT EXISTS (SELECT 1 FROM "VendorOrder" v WHERE v."orderId" = o.id)) THEN
    RAISE EXCEPTION 'A ride needs its own real order with the quoted fare' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ride_insert_guard BEFORE INSERT ON "Ride" FOR EACH ROW EXECUTE FUNCTION ride_insert_valid();

-- The fare, the two points and the start code never change; a finished ride never changes; stages move forward only
-- (a Rider who gives the ride back sends it to SEARCHING again); every change raises the version by one.
CREATE FUNCTION protect_ride() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."stage" IN ('COMPLETED','CANCELLED') THEN RAISE EXCEPTION 'A finished ride is immutable' USING ERRCODE='23514'; END IF;
  IF ROW(NEW."orderId",NEW."quoteId",NEW."customerId",NEW."pickupText",NEW."pickupLat",NEW."pickupLng",NEW."farePiasters",NEW."commissionPiasters",NEW."startCode",NEW."createdAt")
    IS DISTINCT FROM ROW(OLD."orderId",OLD."quoteId",OLD."customerId",OLD."pickupText",OLD."pickupLat",OLD."pickupLng",OLD."farePiasters",OLD."commissionPiasters",OLD."startCode",OLD."createdAt") THEN
    RAISE EXCEPTION 'Ride fare, points and start code are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW."version" <> OLD."version" + 1 THEN RAISE EXCEPTION 'A ride change raises its version by one' USING ERRCODE='23514'; END IF;
  IF NOT ((OLD."stage"='SEARCHING' AND NEW."stage" IN ('SEARCHING','ASSIGNED','CANCELLED'))
    OR (OLD."stage"='ASSIGNED' AND NEW."stage" IN ('ARRIVED','SEARCHING','CANCELLED'))
    OR (OLD."stage"='ARRIVED' AND NEW."stage" IN ('STARTED','SEARCHING','CANCELLED'))
    OR (OLD."stage"='STARTED' AND NEW."stage" IN ('COMPLETED','CANCELLED'))) THEN
    RAISE EXCEPTION 'Invalid ride stage change' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ride_guard BEFORE UPDATE ON "Ride" FOR EACH ROW EXECUTE FUNCTION protect_ride();

-- A ride's order has no delivery quote, so protect_quoted_order() does not cover it. This does: its customer, region,
-- destination, fare (the delivery fee), commission and vehicle stay as quoted, and it never gets goods.
CREATE FUNCTION protect_ride_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."quoteId",NEW."customerId",NEW."regionId",NEW."isSandbox",NEW."destinationText",NEW."destinationLat",NEW."destinationLng",NEW."productsTotalPiasters",NEW."deliveryFeePiasters",NEW."chosenVehicleType",NEW."routeMeters",NEW."pricingRuleVersion",NEW."commissionBpsSnapshot",NEW."commissionPiasters",NEW."locationConsentAt")
    IS DISTINCT FROM ROW(OLD."quoteId",OLD."customerId",OLD."regionId",OLD."isSandbox",OLD."destinationText",OLD."destinationLat",OLD."destinationLng",OLD."productsTotalPiasters",OLD."deliveryFeePiasters",OLD."chosenVehicleType",OLD."routeMeters",OLD."pricingRuleVersion",OLD."commissionBpsSnapshot",OLD."commissionPiasters",OLD."locationConsentAt")
    AND EXISTS (SELECT 1 FROM "Ride" r WHERE r."orderId" = OLD.id) THEN
    RAISE EXCEPTION 'A ride order keeps its quoted fare and route' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ride_order_guard BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION protect_ride_order();

-- The history is written once.
CREATE FUNCTION ride_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ride history is append-only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER ride_event_guard BEFORE UPDATE OR DELETE ON "RideEvent" FOR EACH ROW EXECUTE FUNCTION ride_event_append_only();
