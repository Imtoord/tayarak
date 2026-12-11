-- "Order anything" (اطلب أي حاجة), docs/production/ANYTHING_ORDERS.md. Tables as Prisma generates them, then the rules
-- PostgreSQL enforces whatever the API does: a fee fixed once quoted, a spending limit that only rises, a receipt that
-- never exceeds it and never changes, allowed status moves only, append-only history; and the cash ledger extended so
-- an "order anything" request is a subject of its own, with every existing kind keeping exactly its old rules.
--
-- Rollback (before any request exists): drop the four Anything tables and the AnythingOrderStatus type, drop
-- CashLedgerEntry."anythingOrderId", and restore cash_ledger_entry_guard, tayarak_cash_ledger_rider_position and
-- CashLedgerEntry_parties_by_kind from 20261206003000_production_cash_ledger. The two enum values stay (PostgreSQL
-- cannot drop enum values); no row uses them.

-- CreateEnum
CREATE TYPE "AnythingOrderStatus" AS ENUM ('QUOTED', 'OPEN', 'ACCEPTED', 'PURCHASED', 'DELIVERED', 'CANCELLED', 'DISPUTED');

-- AlterTable
ALTER TABLE "CashLedgerEntry" ADD COLUMN     "anythingOrderId" TEXT;

-- CreateTable
CREATE TABLE "AnythingOrder" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "status" "AnythingOrderStatus" NOT NULL DEFAULT 'QUOTED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "items" JSONB NOT NULL,
    "storeName" TEXT,
    "storeLat" DECIMAL(10,7),
    "storeLng" DECIMAL(10,7),
    "notes" TEXT,
    "destinationText" TEXT NOT NULL,
    "destinationLat" DECIMAL(10,7) NOT NULL,
    "destinationLng" DECIMAL(10,7) NOT NULL,
    "vehicleType" "VehicleType" NOT NULL,
    "routeMeters" INTEGER NOT NULL,
    "routeProvider" TEXT NOT NULL,
    "feePiasters" INTEGER NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "commissionPiasters" INTEGER NOT NULL,
    "tariffId" TEXT NOT NULL,
    "tariffVersion" INTEGER NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "maxGoodsPiasters" INTEGER NOT NULL,
    "requestedGoodsPiasters" INTEGER,
    "requestedNote" TEXT,
    "receiptPiasters" INTEGER,
    "receiptImageId" TEXT,
    "unavailableItems" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "riderId" TEXT,
    "quoteExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "restrictedConsentAt" TIMESTAMPTZ(3),
    "confirmedAt" TIMESTAMPTZ(3),
    "acceptedAt" TIMESTAMPTZ(3),
    "purchasedAt" TIMESTAMPTZ(3),
    "deliveredAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "cancelledBy" TEXT,
    "receiptAnswer" "CashLedgerAnswer",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AnythingOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnythingOrderEvent" (
    "id" TEXT NOT NULL,
    "anythingOrderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnythingOrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnythingReceiptImage" (
    "id" TEXT NOT NULL,
    "anythingOrderId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnythingReceiptImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnythingOrderNotice" (
    "id" TEXT NOT NULL,
    "anythingOrderId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "pushedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnythingOrderNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AnythingOrder_receiptImageId_key" ON "AnythingOrder"("receiptImageId");

-- CreateIndex
CREATE INDEX "AnythingOrder_regionId_status_createdAt_idx" ON "AnythingOrder"("regionId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AnythingOrder_customerId_createdAt_idx" ON "AnythingOrder"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "AnythingOrder_riderId_status_idx" ON "AnythingOrder"("riderId", "status");

-- CreateIndex
CREATE INDEX "AnythingOrderEvent_anythingOrderId_createdAt_idx" ON "AnythingOrderEvent"("anythingOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "AnythingReceiptImage_anythingOrderId_uploadedAt_idx" ON "AnythingReceiptImage"("anythingOrderId", "uploadedAt");

-- CreateIndex
CREATE INDEX "AnythingOrderNotice_pushedAt_createdAt_idx" ON "AnythingOrderNotice"("pushedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AnythingOrderNotice_recipientId_messageId_key" ON "AnythingOrderNotice"("recipientId", "messageId");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_anythingOrderId_idx" ON "CashLedgerEntry"("anythingOrderId");

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AnythingOrder" ADD CONSTRAINT "AnythingOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrder" ADD CONSTRAINT "AnythingOrder_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrder" ADD CONSTRAINT "AnythingOrder_receiptImageId_fkey" FOREIGN KEY ("receiptImageId") REFERENCES "AnythingReceiptImage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrder" ADD CONSTRAINT "AnythingOrder_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrderEvent" ADD CONSTRAINT "AnythingOrderEvent_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrderEvent" ADD CONSTRAINT "AnythingOrderEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingReceiptImage" ADD CONSTRAINT "AnythingReceiptImage_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingReceiptImage" ADD CONSTRAINT "AnythingReceiptImage_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrderNotice" ADD CONSTRAINT "AnythingOrderNotice_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingOrderNotice" ADD CONSTRAINT "AnythingOrderNotice_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------------------------------
-- Rules: the request

ALTER TABLE "AnythingOrder" ADD CONSTRAINT "AnythingOrder_values_valid" CHECK (
  "version" >= 0 AND "routeMeters" >= 0 AND "feePiasters" >= 0 AND "commissionBps" BETWEEN 0 AND 10000
  AND "commissionPiasters" BETWEEN 0 AND "feePiasters" AND "maxGoodsPiasters" > 0
  AND ("requestedGoodsPiasters" IS NULL OR "requestedGoodsPiasters" > "maxGoodsPiasters")
  AND ("receiptPiasters" IS NULL OR ("receiptPiasters" > 0 AND "receiptPiasters" <= "maxGoodsPiasters"))
  AND jsonb_typeof("items") = 'array' AND jsonb_array_length("items") BETWEEN 1 AND 30
  AND ("storeLat" IS NULL) = ("storeLng" IS NULL)
  AND btrim("destinationText") <> '' AND btrim("routeProvider") <> ''
);

-- What each status implies. A Rider holds every request from ACCEPTED on; QUOTED and OPEN have none.
ALTER TABLE "AnythingOrder" ADD CONSTRAINT "AnythingOrder_status_facts" CHECK (
  ("status" NOT IN ('QUOTED', 'OPEN') OR "riderId" IS NULL)
  AND ("status" NOT IN ('ACCEPTED', 'PURCHASED', 'DELIVERED', 'DISPUTED') OR ("riderId" IS NOT NULL AND "acceptedAt" IS NOT NULL))
  AND ("status" NOT IN ('PURCHASED', 'DELIVERED', 'DISPUTED') OR ("receiptPiasters" IS NOT NULL AND "receiptImageId" IS NOT NULL AND "purchasedAt" IS NOT NULL))
  AND ("status" NOT IN ('DELIVERED', 'DISPUTED') OR "deliveredAt" IS NOT NULL)
  AND ("status" IN ('QUOTED', 'CANCELLED') OR "confirmedAt" IS NOT NULL)
  AND ("status" <> 'CANCELLED' OR ("cancelledAt" IS NOT NULL AND "cancelledBy" IN ('CUSTOMER', 'STAFF', 'RESTRICTED')))
  AND ("receiptAnswer" IS NULL OR "status" IN ('DELIVERED', 'DISPUTED'))
);

CREATE FUNCTION anything_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."customerId", NEW."regionId", NEW."items", NEW."storeName", NEW."storeLat", NEW."storeLng", NEW."notes",
      NEW."destinationText", NEW."destinationLat", NEW."destinationLng", NEW."vehicleType", NEW."routeMeters", NEW."routeProvider",
      NEW."feePiasters", NEW."commissionBps", NEW."commissionPiasters", NEW."tariffId", NEW."tariffVersion", NEW."policyVersion",
      NEW."quoteExpiresAt", NEW."createdAt")
     IS DISTINCT FROM
     (OLD."customerId", OLD."regionId", OLD."items", OLD."storeName", OLD."storeLat", OLD."storeLng", OLD."notes",
      OLD."destinationText", OLD."destinationLat", OLD."destinationLng", OLD."vehicleType", OLD."routeMeters", OLD."routeProvider",
      OLD."feePiasters", OLD."commissionBps", OLD."commissionPiasters", OLD."tariffId", OLD."tariffVersion", OLD."policyVersion",
      OLD."quoteExpiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'An order-anything request keeps what was quoted; quote a new one instead' USING ERRCODE = '23514';
  END IF;
  IF NEW."maxGoodsPiasters" < OLD."maxGoodsPiasters" THEN
    RAISE EXCEPTION 'The spending limit of a request only rises' USING ERRCODE = '23514';
  END IF;
  IF OLD."receiptPiasters" IS NOT NULL AND (NEW."receiptPiasters", NEW."receiptImageId") IS DISTINCT FROM (OLD."receiptPiasters", OLD."receiptImageId") THEN
    RAISE EXCEPTION 'A recorded receipt never changes' USING ERRCODE = '23514';
  END IF;
  IF OLD."receiptAnswer" IS NOT NULL AND NEW."receiptAnswer" IS DISTINCT FROM OLD."receiptAnswer" THEN
    RAISE EXCEPTION 'The customer answered this delivery already' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
       (OLD."status" = 'QUOTED' AND NEW."status" IN ('OPEN', 'CANCELLED'))
    OR (OLD."status" = 'OPEN' AND NEW."status" IN ('ACCEPTED', 'CANCELLED'))
    OR (OLD."status" = 'ACCEPTED' AND NEW."status" IN ('OPEN', 'PURCHASED', 'CANCELLED'))
    OR (OLD."status" = 'PURCHASED' AND NEW."status" IN ('DELIVERED', 'CANCELLED'))
    OR (OLD."status" = 'DELIVERED' AND NEW."status" = 'DISPUTED')) THEN
    RAISE EXCEPTION 'An order-anything request cannot go from % to %', OLD."status", NEW."status" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER anything_order_guard BEFORE UPDATE ON "AnythingOrder" FOR EACH ROW EXECUTE FUNCTION anything_order_guard();

-- History and receipt photos are evidence: written once, never changed or removed. (The API's login also has no
-- UPDATE or DELETE on them: deploy/db/grants.sql.)
CREATE FUNCTION anything_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Order-anything history and receipts are append-only (%)', TG_OP USING ERRCODE = '55000';
END $$;
CREATE TRIGGER anything_order_event_append_only BEFORE UPDATE OR DELETE ON "AnythingOrderEvent" FOR EACH ROW EXECUTE FUNCTION anything_append_only();
CREATE TRIGGER anything_order_event_no_truncate BEFORE TRUNCATE ON "AnythingOrderEvent" FOR EACH STATEMENT EXECUTE FUNCTION anything_append_only();
CREATE TRIGGER anything_receipt_image_append_only BEFORE UPDATE OR DELETE ON "AnythingReceiptImage" FOR EACH ROW EXECUTE FUNCTION anything_append_only();
CREATE TRIGGER anything_receipt_image_no_truncate BEFORE TRUNCATE ON "AnythingReceiptImage" FOR EACH STATEMENT EXECUTE FUNCTION anything_append_only();

-- A chosen receipt must be one of the request's own photos.
CREATE FUNCTION anything_receipt_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."receiptImageId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "AnythingReceiptImage" WHERE id = NEW."receiptImageId" AND "anythingOrderId" = NEW.id) THEN
    RAISE EXCEPTION 'The receipt photo belongs to another request' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER anything_receipt_owner BEFORE INSERT OR UPDATE OF "receiptImageId" ON "AnythingOrder" FOR EACH ROW EXECUTE FUNCTION anything_receipt_owner();


-- ---------------------------------------------------------------------------------------------------------------------
-- Rules: the cash ledger. Every existing kind keeps its parties and now also names no request; the fee collection and
-- the commission accrual name exactly one subject (an order or a request); the two new kinds name a request only.

-- DROP reviewed: replaces CashLedgerEntry_parties_by_kind with the same rule for every existing kind plus the two order-anything kinds; no row or column is removed.
ALTER TABLE "CashLedgerEntry" DROP CONSTRAINT "CashLedgerEntry_parties_by_kind";
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_parties_by_kind" CHECK (
  CASE "kind"
    WHEN 'MERCHANT_GOODS_PAYMENT' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL
    WHEN 'MERCHANT_GOODS_REFUND' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL
    WHEN 'CUSTOMER_GOODS_COLLECTION' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL
    WHEN 'CUSTOMER_FEE_COLLECTION' THEN ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL
    WHEN 'RIDER_COMMISSION_ACCRUAL' THEN ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL
    WHEN 'RIDER_COMMISSION_PAYMENT' THEN "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL AND "revision" = 1
    WHEN 'REVERSAL' THEN "reversalOfId" IS NOT NULL
    WHEN 'ANYTHING_GOODS_PURCHASE' THEN "anythingOrderId" IS NOT NULL AND "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL
    WHEN 'ANYTHING_GOODS_COLLECTION' THEN "anythingOrderId" IS NOT NULL AND "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL
  END
);

-- One live row per kind per request, as CashLedgerEntry_subject_revision does for orders.
CREATE UNIQUE INDEX "CashLedgerEntry_anything_subject_revision" ON "CashLedgerEntry" ("kind", "anythingOrderId", "revision")
  WHERE "anythingOrderId" IS NOT NULL AND "kind" <> 'REVERSAL';

-- 20261206003000's guard, with the request as a subject: a real customer that matches, the one-live-row rule counted
-- per request, and a reversal that names the same request. Nothing changes for rows that name an order.
CREATE OR REPLACE FUNCTION cash_ledger_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o RECORD; v RECORD; a RECORD; original RECORD; earlier integer; unreversed integer;
BEGIN
  IF NEW."orderId" IS NOT NULL THEN
    SELECT "isSandbox", "customerId" INTO o FROM "Order" WHERE id = NEW."orderId" FOR SHARE;
    IF o."isSandbox" THEN RAISE EXCEPTION 'The cash ledger records real orders only' USING ERRCODE = '23514'; END IF;
    IF NEW."customerId" IS NOT NULL AND NEW."customerId" <> o."customerId" THEN
      RAISE EXCEPTION 'Cash ledger customer must be the order''s customer' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."anythingOrderId" IS NOT NULL THEN
    SELECT "customerId", "riderId" INTO a FROM "AnythingOrder" WHERE id = NEW."anythingOrderId" FOR SHARE;
    IF NEW."customerId" IS NOT NULL AND NEW."customerId" <> a."customerId" THEN
      RAISE EXCEPTION 'Cash ledger customer must be the request''s customer' USING ERRCODE = '23514';
    END IF;
    IF NEW."kind" <> 'REVERSAL' AND a."riderId" IS DISTINCT FROM NEW."riderId" THEN
      RAISE EXCEPTION 'Cash ledger Rider must be the request''s Rider' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."vendorOrderId" IS NOT NULL THEN
    SELECT "orderId", "branchId" INTO v FROM "VendorOrder" WHERE id = NEW."vendorOrderId" FOR SHARE;
    IF v."orderId" <> NEW."orderId" THEN RAISE EXCEPTION 'Cash ledger shop order must belong to the order' USING ERRCODE = '23514'; END IF;
    IF NEW."branchId" IS NOT NULL AND NEW."branchId" <> v."branchId" THEN
      RAISE EXCEPTION 'Cash ledger shop must be the shop order''s branch' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."kind" = 'REVERSAL' THEN
    SELECT * INTO original FROM "CashLedgerEntry" WHERE id = NEW."reversalOfId";
    IF original."kind" = 'REVERSAL' THEN RAISE EXCEPTION 'A reversal cannot be reversed; record the row again' USING ERRCODE = '23514'; END IF;
    IF NEW."amountPiasters" <> original."amountPiasters" OR NEW."riderId" <> original."riderId"
       OR NEW."orderId" IS DISTINCT FROM original."orderId" OR NEW."vendorOrderId" IS DISTINCT FROM original."vendorOrderId"
       OR NEW."branchId" IS DISTINCT FROM original."branchId" OR NEW."customerId" IS DISTINCT FROM original."customerId"
       OR NEW."anythingOrderId" IS DISTINCT FROM original."anythingOrderId" THEN
      RAISE EXCEPTION 'A reversal must name the same parties and amount as the row it cancels' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."kind" <> 'RIDER_COMMISSION_PAYMENT' THEN
    IF NEW."anythingOrderId" IS NOT NULL THEN
      SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
        INTO earlier, unreversed
        FROM "CashLedgerEntry" e
       WHERE e."kind" = NEW."kind" AND e."anythingOrderId" = NEW."anythingOrderId";
    ELSE
      SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
        INTO earlier, unreversed
        FROM "CashLedgerEntry" e
       WHERE e."kind" = NEW."kind" AND e."orderId" = NEW."orderId" AND e."vendorOrderId" IS NOT DISTINCT FROM NEW."vendorOrderId";
    END IF;
    IF NEW."revision" <> earlier + 1 OR unreversed > 0 THEN
      RAISE EXCEPTION 'Only one live % per subject: reverse revision % before recording revision %', NEW."kind", earlier, earlier + 1
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 20261206003000's position, with goods bought for a request counted as paid out and the receipt amount collected
-- from the customer counted as goods collected. Same columns, so every reader keeps working.
CREATE OR REPLACE FUNCTION tayarak_cash_ledger_rider_position(p_rider text)
RETURNS TABLE (
  goods_paid_to_shops_piasters bigint, goods_refunded_by_shops_piasters bigint, goods_collected_piasters bigint,
  fees_collected_piasters bigint, commission_accrued_piasters bigint, commission_paid_piasters bigint,
  net_cash_piasters bigint, commission_outstanding_piasters bigint)
LANGUAGE sql STABLE AS $$
  WITH signed AS (
    SELECT coalesce(o."kind", e."kind") AS kind, CASE WHEN e."kind" = 'REVERSAL' THEN -e."amountPiasters" ELSE e."amountPiasters" END::bigint AS amount
      FROM "CashLedgerEntry" e LEFT JOIN "CashLedgerEntry" o ON o.id = e."reversalOfId"
     WHERE e."riderId" = p_rider
  ), totals AS (
    SELECT coalesce(sum(amount) FILTER (WHERE kind IN ('MERCHANT_GOODS_PAYMENT', 'ANYTHING_GOODS_PURCHASE')), 0)::bigint AS paid,
           coalesce(sum(amount) FILTER (WHERE kind = 'MERCHANT_GOODS_REFUND'), 0)::bigint AS refunded,
           coalesce(sum(amount) FILTER (WHERE kind IN ('CUSTOMER_GOODS_COLLECTION', 'ANYTHING_GOODS_COLLECTION')), 0)::bigint AS goods,
           coalesce(sum(amount) FILTER (WHERE kind = 'CUSTOMER_FEE_COLLECTION'), 0)::bigint AS fees,
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_COMMISSION_ACCRUAL'), 0)::bigint AS accrued,
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_COMMISSION_PAYMENT'), 0)::bigint AS commission_paid
      FROM signed
  )
  SELECT paid, refunded, goods, fees, accrued, commission_paid,
         goods + fees + refunded - paid - commission_paid, accrued - commission_paid
    FROM totals
$$;
