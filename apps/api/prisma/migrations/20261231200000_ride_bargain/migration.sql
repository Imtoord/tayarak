-- Personal ride: the customer and the Rider agree on the fare before the trip (docs/production/PERSONAL_RIDE.md,
-- "Agreeing on the price"). The customer names a fare near the suggested one, a Rider takes it or proposes a higher one,
-- and the customer picks. Two new nullable columns; no row is changed. The guards of 20261211001000_rides are replaced so
-- that a fare can move, and only then:
--   * while the ride is searching, or on the step into or out of searching;
--   * between 80% and 150% of the suggested fare (the quote's);
--   * with the commission of that fare at the quote's own rate, and with the ride's order carrying the same two amounts.
-- An API from before this migration keeps working: it writes the quoted fare, which is inside those limits.
-- Rollback: put back the three functions of 20261211001000_rides, then drop the two triggers and functions at the end and
-- the two columns. Rides agreed at another fare keep it.
ALTER TABLE "Ride" ADD COLUMN "askedPiasters" INTEGER;
ALTER TABLE "RideOffer" ADD COLUMN "proposedPiasters" INTEGER;
ALTER TABLE "Ride" ADD CONSTRAINT "Ride_asked_valid" CHECK ("askedPiasters" IS NULL OR "askedPiasters">0);
ALTER TABLE "RideOffer" ADD CONSTRAINT "RideOffer_proposed_valid" CHECK ("proposedPiasters" IS NULL OR "proposedPiasters">0);

-- Whether a fare may be agreed for a trip quoted at this fare and rate.
CREATE FUNCTION ride_fare_allowed(quoted integer, bps integer, fare integer, commission integer) RETURNS boolean LANGUAGE sql IMMUTABLE AS
$$ SELECT fare::bigint * 100 BETWEEN quoted::bigint * 80 AND quoted::bigint * 150 AND commission::bigint = fare::bigint * bps / 10000 $$;

CREATE OR REPLACE FUNCTION ride_insert_valid() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."stage" <> 'SEARCHING' OR NEW."version" <> 0 THEN RAISE EXCEPTION 'A ride starts by searching for a Rider' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Order" o JOIN "RideQuote" q ON q.id = NEW."quoteId"
      WHERE o.id = NEW."orderId" AND NOT o."isSandbox" AND o."quoteId" IS NULL AND o."customerId" = NEW."customerId" AND q."customerId" = NEW."customerId" AND q."regionId" = o."regionId"
        AND o."productsTotalPiasters" = 0 AND o."deliveryFeePiasters" = NEW."farePiasters" AND o."commissionPiasters" = NEW."commissionPiasters" AND o."commissionBpsSnapshot" = q."commissionBps"
        AND ride_fare_allowed(q."farePiasters", q."commissionBps", NEW."farePiasters", NEW."commissionPiasters") AND NOT q."isMock"
        AND (NEW."askedPiasters" IS NULL OR NEW."askedPiasters" = NEW."farePiasters")
        AND NOT EXISTS (SELECT 1 FROM "VendorOrder" v WHERE v."orderId" = o.id)) THEN
    RAISE EXCEPTION 'A ride needs its own real order with the quoted fare' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION protect_ride() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."stage" IN ('COMPLETED','CANCELLED') THEN RAISE EXCEPTION 'A finished ride is immutable' USING ERRCODE='23514'; END IF;
  IF ROW(NEW."orderId",NEW."quoteId",NEW."customerId",NEW."pickupText",NEW."pickupLat",NEW."pickupLng",NEW."startCode",NEW."createdAt")
    IS DISTINCT FROM ROW(OLD."orderId",OLD."quoteId",OLD."customerId",OLD."pickupText",OLD."pickupLat",OLD."pickupLng",OLD."startCode",OLD."createdAt") THEN
    RAISE EXCEPTION 'Ride points and start code are immutable' USING ERRCODE='23514';
  END IF;
  IF ROW(NEW."farePiasters",NEW."commissionPiasters",NEW."askedPiasters") IS DISTINCT FROM ROW(OLD."farePiasters",OLD."commissionPiasters",OLD."askedPiasters") THEN
    IF NEW."stage" = 'CANCELLED' OR NOT (OLD."stage" = 'SEARCHING' OR NEW."stage" = 'SEARCHING') THEN
      RAISE EXCEPTION 'An agreed ride fare is immutable' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "RideQuote" q WHERE q.id = NEW."quoteId" AND ride_fare_allowed(q."farePiasters", q."commissionBps", NEW."farePiasters", NEW."commissionPiasters")) THEN
      RAISE EXCEPTION 'A ride fare stays near the suggested one' USING ERRCODE='23514';
    END IF;
  END IF;
  -- The order is written first, so a fare changed on one side only is caught here.
  IF NOT EXISTS (SELECT 1 FROM "Order" o WHERE o.id = NEW."orderId" AND o."deliveryFeePiasters" = NEW."farePiasters" AND o."commissionPiasters" = NEW."commissionPiasters") THEN
    RAISE EXCEPTION 'A ride and its order carry the same fare' USING ERRCODE='23514';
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

CREATE OR REPLACE FUNCTION protect_ride_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."quoteId",NEW."customerId",NEW."regionId",NEW."isSandbox",NEW."destinationText",NEW."destinationLat",NEW."destinationLng",NEW."productsTotalPiasters",NEW."chosenVehicleType",NEW."routeMeters",NEW."pricingRuleVersion",NEW."commissionBpsSnapshot",NEW."locationConsentAt")
    IS DISTINCT FROM ROW(OLD."quoteId",OLD."customerId",OLD."regionId",OLD."isSandbox",OLD."destinationText",OLD."destinationLat",OLD."destinationLng",OLD."productsTotalPiasters",OLD."chosenVehicleType",OLD."routeMeters",OLD."pricingRuleVersion",OLD."commissionBpsSnapshot",OLD."locationConsentAt")
    AND EXISTS (SELECT 1 FROM "Ride" r WHERE r."orderId" = OLD.id) THEN
    RAISE EXCEPTION 'A ride order keeps its quoted fare and route' USING ERRCODE='23514';
  END IF;
  -- CONFIRMED is the order of a ride that searches for a Rider: the only time its fare may move.
  IF ROW(NEW."deliveryFeePiasters",NEW."commissionPiasters") IS DISTINCT FROM ROW(OLD."deliveryFeePiasters",OLD."commissionPiasters")
    AND EXISTS (SELECT 1 FROM "Ride" r JOIN "RideQuote" q ON q.id = r."quoteId" WHERE r."orderId" = OLD.id
      AND NOT ((OLD.status = 'CONFIRMED' OR NEW.status = 'CONFIRMED') AND ride_fare_allowed(q."farePiasters", q."commissionBps", NEW."deliveryFeePiasters", COALESCE(NEW."commissionPiasters", -1)))) THEN
    RAISE EXCEPTION 'A ride order keeps its agreed fare' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Live signals (20261225120000_live_signals): a Rider's price reaches the customer, and a new fare reaches every Rider
-- who holds the ride. As there, a signal says only that something changed.
CREATE FUNCTION tayarak_signal_ride_price() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', r."customerId", 'k', 'change')) FROM "Ride" r WHERE r."orderId" = NEW."rideId";
  RETURN NULL;
END $$;
CREATE TRIGGER "RideOffer_signal_price" AFTER UPDATE ON "RideOffer" FOR EACH ROW
  WHEN (OLD."proposedPiasters" IS DISTINCT FROM NEW."proposedPiasters" OR (NEW."proposedPiasters" IS NOT NULL AND OLD.state IS DISTINCT FROM NEW.state)) EXECUTE FUNCTION tayarak_signal_ride_price();
CREATE FUNCTION tayarak_signal_ride_fare() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM tayarak_signal(jsonb_build_object('u', r."userId", 'k', 'change')) FROM "RideOffer" o JOIN "Rider" r ON r.id = o."riderId" WHERE o."rideId" = NEW."orderId" AND o.state = 'OFFERED';
  RETURN NULL;
END $$;
CREATE TRIGGER "Ride_signal_fare" AFTER UPDATE OF "farePiasters" ON "Ride" FOR EACH ROW WHEN (OLD."farePiasters" IS DISTINCT FROM NEW."farePiasters") EXECUTE FUNCTION tayarak_signal_ride_fare();
