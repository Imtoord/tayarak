-- Parcel sending rules (owner decision D17, docs/production/PARCELS.md).
-- policyVersion: the version of the sending rules the sender accepted when placing the parcel. Parcels placed before
--   the rules were versioned have none.
-- refusedReason: why the Rider refused the parcel at pickup (prohibited item, not sealed, too big, sender absent). The
--   parcel is then cancelled at no cost; a refusal happens only before pickup.

ALTER TABLE "ParcelDetail" ADD COLUMN "policyVersion" TEXT;
ALTER TABLE "ParcelDetail" ADD COLUMN "refusedReason" TEXT;

ALTER TABLE "ParcelDetail" ADD CONSTRAINT "ParcelDetail_policy_valid" CHECK (
  ("policyVersion" IS NULL OR "policyVersion" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  AND ("refusedReason" IS NULL OR ("refusedReason" IN ('PROHIBITED', 'NOT_SEALED', 'TOO_BIG', 'SENDER_ABSENT') AND "pickedUpAt" IS NULL))
);

-- The accepted rules join what the sender handed over, fixed once placed; a refusal, once recorded, never changes.
CREATE OR REPLACE FUNCTION parcel_detail_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."orderId", NEW."pickupText", NEW."pickupLat", NEW."pickupLng", NEW."pickupNote", NEW."recipientName", NEW."recipientPhone", NEW."description",
         NEW."size", NEW."weightGrams", NEW."volumeCm3", NEW."cargoClass", NEW."feePayer", NEW."declaredAt", NEW."handoverCode", NEW."createdAt", NEW."policyVersion")
     IS DISTINCT FROM
     ROW(OLD."orderId", OLD."pickupText", OLD."pickupLat", OLD."pickupLng", OLD."pickupNote", OLD."recipientName", OLD."recipientPhone", OLD."description",
         OLD."size", OLD."weightGrams", OLD."volumeCm3", OLD."cargoClass", OLD."feePayer", OLD."declaredAt", OLD."handoverCode", OLD."createdAt", OLD."policyVersion") THEN
    RAISE EXCEPTION 'A parcel''s details are fixed once it is placed' USING ERRCODE = '23514';
  END IF;
  -- A recorded step is never undone or moved.
  IF (OLD."pickedUpAt" IS NOT NULL AND NEW."pickedUpAt" IS DISTINCT FROM OLD."pickedUpAt")
     OR (OLD."deliveredAt" IS NOT NULL AND NEW."deliveredAt" IS DISTINCT FROM OLD."deliveredAt")
     OR (OLD."returnStartedAt" IS NOT NULL AND NEW."returnStartedAt" IS DISTINCT FROM OLD."returnStartedAt")
     OR (OLD."returnedAt" IS NOT NULL AND NEW."returnedAt" IS DISTINCT FROM OLD."returnedAt")
     OR (OLD."refusedReason" IS NOT NULL AND NEW."refusedReason" IS DISTINCT FROM OLD."refusedReason") THEN
    RAISE EXCEPTION 'A parcel step already recorded cannot change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
