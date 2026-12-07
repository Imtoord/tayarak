-- Combines the two earlier rewrites of protect_quoted_order(), which each started from the pre-F10 version:
--   * 20261208003000_substitutions let a quoted order's goods total follow an applied substitution
--     (it stays bound to its shop orders by order_products_total_consistent);
--   * 20261208005000_scheduled_orders let a scheduled order moved to another slot move its delivery deadline
--     by the same amount, and re-froze the goods total because it did not know about substitutions.
-- Quoted fee, commission, route, destination, customer and region stay fixed.
CREATE OR REPLACE FUNCTION protect_quoted_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."quoteId" IS NOT NULL AND ROW(NEW."quoteId",NEW."customerId",NEW."regionId",NEW."destinationText",NEW."destinationLat",NEW."destinationLng",NEW."deliveryFeePiasters",NEW."chosenVehicleType",NEW."routeMeters",NEW."pricingRuleVersion",NEW."commissionBpsSnapshot",NEW."commissionPiasters",NEW."locationConsentAt")
    IS DISTINCT FROM ROW(OLD."quoteId",OLD."customerId",OLD."regionId",OLD."destinationText",OLD."destinationLat",OLD."destinationLng",OLD."deliveryFeePiasters",OLD."chosenVehicleType",OLD."routeMeters",OLD."pricingRuleVersion",OLD."commissionBpsSnapshot",OLD."commissionPiasters",OLD."locationConsentAt") THEN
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
