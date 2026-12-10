-- Parcel delivery (docs/production/PARCELS.md): a customer sends a package from one address to another. A parcel is an
-- Order of kind PARCEL with no shop orders and a goods total of 0, so the cash ledger, dispatch, tracking, chat and
-- support work on it unchanged. Additive only: every existing order and quote becomes kind STORE, as before.

-- CreateEnum
CREATE TYPE "OrderKind" AS ENUM ('STORE', 'PARCEL');

-- CreateEnum
CREATE TYPE "ParcelSize" AS ENUM ('SMALL', 'MEDIUM', 'LARGE');

-- CreateEnum
CREATE TYPE "ParcelFeePayer" AS ENUM ('SENDER', 'RECIPIENT');

-- AlterTable: a parcel quote prices two addresses and has no cart.
ALTER TABLE "DeliveryQuote" ADD COLUMN     "kind" "OrderKind" NOT NULL DEFAULT 'STORE',
ALTER COLUMN "cartId" DROP NOT NULL,
ALTER COLUMN "cartVersion" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "kind" "OrderKind" NOT NULL DEFAULT 'STORE';

-- CreateTable
CREATE TABLE "ParcelDetail" (
    "orderId" TEXT NOT NULL,
    "pickupText" TEXT NOT NULL,
    "pickupLat" DECIMAL(10,7) NOT NULL,
    "pickupLng" DECIMAL(10,7) NOT NULL,
    "pickupNote" TEXT,
    "recipientName" TEXT NOT NULL,
    "recipientPhone" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "size" "ParcelSize" NOT NULL,
    "weightGrams" INTEGER NOT NULL,
    "volumeCm3" INTEGER NOT NULL,
    "cargoClass" TEXT NOT NULL,
    "feePayer" "ParcelFeePayer" NOT NULL,
    "declaredAt" TIMESTAMPTZ(3) NOT NULL,
    "handoverCode" TEXT NOT NULL,
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "codeLockedAt" TIMESTAMPTZ(3),
    "pickedUpAt" TIMESTAMPTZ(3),
    "deliveredAt" TIMESTAMPTZ(3),
    "returnStartedAt" TIMESTAMPTZ(3),
    "returnReason" TEXT,
    "returnedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ParcelDetail_pkey" PRIMARY KEY ("orderId")
);

-- CreateIndex
CREATE INDEX "Order_kind_regionId_createdAt_idx" ON "Order"("kind", "regionId", "createdAt");

-- AddForeignKey
ALTER TABLE "ParcelDetail" ADD CONSTRAINT "ParcelDetail_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------------------------------
-- Rules

-- A store quote names its cart; a parcel quote has none and prices no goods.
ALTER TABLE "DeliveryQuote" ADD CONSTRAINT "DeliveryQuote_kind_valid" CHECK (
  CASE "kind"
    WHEN 'STORE' THEN "cartId" IS NOT NULL AND "cartVersion" IS NOT NULL
    WHEN 'PARCEL' THEN "cartId" IS NULL AND "cartVersion" IS NULL AND "productsPiasters" = 0
  END
);

-- A parcel is always a real order with no goods principal.
ALTER TABLE "Order" ADD CONSTRAINT "Order_parcel_valid" CHECK ("kind" <> 'PARCEL' OR ("productsTotalPiasters" = 0 AND NOT "isSandbox"));

ALTER TABLE "ParcelDetail" ADD CONSTRAINT "ParcelDetail_values_valid" CHECK (
  "weightGrams" > 0 AND "volumeCm3" > 0 AND "codeAttempts" BETWEEN 0 AND 5
  AND "handoverCode" ~ '^[0-9]{4}$' AND "recipientPhone" ~ '^\+[1-9][0-9]{7,14}$'
  AND length("pickupText") BETWEEN 1 AND 500 AND length("recipientName") BETWEEN 1 AND 80 AND length("description") BETWEEN 1 AND 200
  AND ("pickupNote" IS NULL OR length("pickupNote") <= 300) AND ("returnReason" IS NULL OR length("returnReason") <= 500)
  AND btrim("cargoClass") <> ''
);

-- The parcel's steps happen in order, and a parcel is either delivered or brought back, never both.
ALTER TABLE "ParcelDetail" ADD CONSTRAINT "ParcelDetail_steps_valid" CHECK (
  ("deliveredAt" IS NULL OR "pickedUpAt" IS NOT NULL)
  AND ("returnStartedAt" IS NULL OR "pickedUpAt" IS NOT NULL)
  AND ("returnedAt" IS NULL OR "returnStartedAt" IS NOT NULL)
  AND ("deliveredAt" IS NULL OR "returnStartedAt" IS NULL)
);

-- Details belong to a parcel order only; a parcel order never gets a shop order; an order's kind never changes.
CREATE FUNCTION parcel_kind_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k "OrderKind";
BEGIN
  IF TG_TABLE_NAME = 'Order' THEN
    IF NEW."kind" IS DISTINCT FROM OLD."kind" THEN RAISE EXCEPTION 'An order''s kind cannot change' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
  END IF;
  SELECT "kind" INTO k FROM "Order" WHERE id = NEW."orderId";
  IF TG_TABLE_NAME = 'ParcelDetail' AND k IS DISTINCT FROM 'PARCEL' THEN
    RAISE EXCEPTION 'Parcel details belong to a parcel order' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'VendorOrder' AND k = 'PARCEL' THEN
    RAISE EXCEPTION 'A parcel order has no shop orders' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER parcel_order_kind_fixed BEFORE UPDATE OF "kind" ON "Order" FOR EACH ROW EXECUTE FUNCTION parcel_kind_guard();
CREATE TRIGGER parcel_detail_kind BEFORE INSERT OR UPDATE OF "orderId" ON "ParcelDetail" FOR EACH ROW EXECUTE FUNCTION parcel_kind_guard();
CREATE TRIGGER parcel_no_vendor_orders BEFORE INSERT OR UPDATE OF "orderId" ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION parcel_kind_guard();

-- What the sender handed over is fixed once recorded: addresses, recipient, size, payer and code.
CREATE FUNCTION parcel_detail_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."orderId", NEW."pickupText", NEW."pickupLat", NEW."pickupLng", NEW."pickupNote", NEW."recipientName", NEW."recipientPhone", NEW."description",
         NEW."size", NEW."weightGrams", NEW."volumeCm3", NEW."cargoClass", NEW."feePayer", NEW."declaredAt", NEW."handoverCode", NEW."createdAt")
     IS DISTINCT FROM
     ROW(OLD."orderId", OLD."pickupText", OLD."pickupLat", OLD."pickupLng", OLD."pickupNote", OLD."recipientName", OLD."recipientPhone", OLD."description",
         OLD."size", OLD."weightGrams", OLD."volumeCm3", OLD."cargoClass", OLD."feePayer", OLD."declaredAt", OLD."handoverCode", OLD."createdAt") THEN
    RAISE EXCEPTION 'A parcel''s details are fixed once it is placed' USING ERRCODE = '23514';
  END IF;
  -- A recorded step is never undone or moved.
  IF (OLD."pickedUpAt" IS NOT NULL AND NEW."pickedUpAt" IS DISTINCT FROM OLD."pickedUpAt")
     OR (OLD."deliveredAt" IS NOT NULL AND NEW."deliveredAt" IS DISTINCT FROM OLD."deliveredAt")
     OR (OLD."returnStartedAt" IS NOT NULL AND NEW."returnStartedAt" IS DISTINCT FROM OLD."returnStartedAt")
     OR (OLD."returnedAt" IS NOT NULL AND NEW."returnedAt" IS DISTINCT FROM OLD."returnedAt") THEN
    RAISE EXCEPTION 'A parcel step already recorded cannot change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER parcel_detail_fixed BEFORE UPDATE ON "ParcelDetail" FOR EACH ROW EXECUTE FUNCTION parcel_detail_fixed();
