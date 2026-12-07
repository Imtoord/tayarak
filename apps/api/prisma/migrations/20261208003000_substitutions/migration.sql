-- F10.9: missing items and substitutions (docs/production/SUBSTITUTIONS.md).
-- The customer's choice is fixed on the order; a shop proposes per line; the original lines stay as history.

-- CreateEnum
CREATE TYPE "SubstitutionPreference" AS ENUM ('ACCEPT_ALTERNATIVES', 'CONTACT_ME', 'REMOVE_MISSING');

-- CreateEnum
CREATE TYPE "SubstitutionKind" AS ENUM ('REMOVE', 'REPLACE');

-- CreateEnum
CREATE TYPE "SubstitutionStatus" AS ENUM ('PENDING', 'APPLIED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SubstitutionAction" AS ENUM ('PROPOSED', 'APPLIED', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "substitutionPreference" "SubstitutionPreference" NOT NULL DEFAULT 'CONTACT_ME';

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "removedQty" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "replacesItemId" TEXT,
ADD COLUMN     "substitutionId" TEXT;

-- CreateTable
CREATE TABLE "SubstitutionProposal" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "vendorOrderId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "kind" "SubstitutionKind" NOT NULL,
    "status" "SubstitutionStatus" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "preference" "SubstitutionPreference" NOT NULL,
    "oldNameSnapshot" TEXT NOT NULL,
    "oldUnitPricePiasters" INTEGER NOT NULL,
    "oldQty" INTEGER NOT NULL,
    "oldLineTotalPiasters" INTEGER NOT NULL,
    "keptQty" INTEGER NOT NULL,
    "replacementProductId" TEXT,
    "newNameSnapshot" TEXT,
    "newUnitPricePiasters" INTEGER,
    "replacementQty" INTEGER,
    "newLineTotalPiasters" INTEGER NOT NULL,
    "differencePiasters" INTEGER NOT NULL,
    "reason" TEXT,
    "proposedById" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubstitutionProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubstitutionEvent" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "action" "SubstitutionAction" NOT NULL,
    "actorId" TEXT,
    "actorRole" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubstitutionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SubstitutionProposal_vendorOrderId_status_idx" ON "SubstitutionProposal"("vendorOrderId", "status");

-- CreateIndex
CREATE INDEX "SubstitutionProposal_orderId_createdAt_idx" ON "SubstitutionProposal"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "SubstitutionProposal_orderItemId_idx" ON "SubstitutionProposal"("orderItemId");

-- CreateIndex
CREATE INDEX "SubstitutionEvent_proposalId_createdAt_idx" ON "SubstitutionEvent"("proposalId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OrderItem_substitutionId_key" ON "OrderItem"("substitutionId");

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_replacesItemId_fkey" FOREIGN KEY ("replacesItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_substitutionId_fkey" FOREIGN KEY ("substitutionId") REFERENCES "SubstitutionProposal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_vendorOrderId_fkey" FOREIGN KEY ("vendorOrderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_replacementProductId_fkey" FOREIGN KEY ("replacementProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_proposedById_fkey" FOREIGN KEY ("proposedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionEvent" ADD CONSTRAINT "SubstitutionEvent_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "SubstitutionProposal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SubstitutionEvent" ADD CONSTRAINT "SubstitutionEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Line and proposal arithmetic, in whole piasters.
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_removed_qty_valid" CHECK ("removedQty" >= 0 AND "removedQty" <= "qty");
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_replacement_pair" CHECK (("replacesItemId" IS NULL) = ("substitutionId" IS NULL) AND ("replacesItemId" IS NULL OR "replacesItemId" <> "id"));
ALTER TABLE "SubstitutionProposal" ADD CONSTRAINT "SubstitutionProposal_amounts_valid" CHECK (
  "oldQty" > 0 AND "oldUnitPricePiasters" >= 0 AND "keptQty" >= 0 AND "keptQty" < "oldQty"
  AND "oldLineTotalPiasters"::bigint = "oldQty"::bigint * "oldUnitPricePiasters"
  AND "version" >= 0 AND btrim("oldNameSnapshot") <> ''
  AND (("kind" = 'REMOVE' AND "replacementProductId" IS NULL AND "newNameSnapshot" IS NULL AND "newUnitPricePiasters" IS NULL AND "replacementQty" IS NULL
        AND "newLineTotalPiasters"::bigint = "keptQty"::bigint * "oldUnitPricePiasters")
    OR ("kind" = 'REPLACE' AND "replacementProductId" IS NOT NULL AND btrim(coalesce("newNameSnapshot", '')) <> '' AND "newUnitPricePiasters" >= 0 AND "replacementQty" > 0
        AND "newLineTotalPiasters"::bigint = "keptQty"::bigint * "oldUnitPricePiasters" + "replacementQty"::bigint * "newUnitPricePiasters"))
  AND "differencePiasters"::bigint = "newLineTotalPiasters"::bigint - "oldLineTotalPiasters"
  AND (("status" = 'PENDING') = ("decidedAt" IS NULL))
);
-- One open proposal per line.
CREATE UNIQUE INDEX "SubstitutionProposal_one_pending_per_line" ON "SubstitutionProposal" ("orderItemId") WHERE "status" = 'PENDING';

-- A proposal is decided once. Its snapshots never change.
CREATE FUNCTION substitution_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Substitution proposals are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."status" <> 'PENDING' OR NEW."version" <= OLD."version"
     OR ROW(NEW."orderId", NEW."vendorOrderId", NEW."orderItemId", NEW."kind", NEW."preference", NEW."oldNameSnapshot", NEW."oldUnitPricePiasters", NEW."oldQty", NEW."oldLineTotalPiasters",
            NEW."keptQty", NEW."replacementProductId", NEW."newNameSnapshot", NEW."newUnitPricePiasters", NEW."replacementQty", NEW."newLineTotalPiasters", NEW."differencePiasters",
            NEW."reason", NEW."proposedById", NEW."expiresAt", NEW."createdAt")
     IS DISTINCT FROM ROW(OLD."orderId", OLD."vendorOrderId", OLD."orderItemId", OLD."kind", OLD."preference", OLD."oldNameSnapshot", OLD."oldUnitPricePiasters", OLD."oldQty", OLD."oldLineTotalPiasters",
            OLD."keptQty", OLD."replacementProductId", OLD."newNameSnapshot", OLD."newUnitPricePiasters", OLD."replacementQty", OLD."newLineTotalPiasters", OLD."differencePiasters",
            OLD."reason", OLD."proposedById", OLD."expiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'A substitution proposal is decided once and never edited' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER substitution_proposal_guard BEFORE UPDATE OR DELETE ON "SubstitutionProposal" FOR EACH ROW EXECUTE FUNCTION substitution_proposal_guard();
CREATE TRIGGER substitution_proposal_no_truncate BEFORE TRUNCATE ON "SubstitutionProposal" FOR EACH STATEMENT EXECUTE FUNCTION evidence_append_only();

-- The proposal's line and shop order belong together.
CREATE FUNCTION substitution_proposal_parties() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "OrderItem" i JOIN "VendorOrder" v ON v.id = i."vendorOrderId" WHERE i.id = NEW."orderItemId" AND v.id = NEW."vendorOrderId" AND v."orderId" = NEW."orderId")
     OR (NEW."replacementProductId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Product" p JOIN "VendorOrder" v ON v."branchId" = p."branchId" WHERE p.id = NEW."replacementProductId" AND v.id = NEW."vendorOrderId")) THEN
    RAISE EXCEPTION 'A substitution names a line of its own shop order and a product of the same branch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER substitution_proposal_parties BEFORE INSERT ON "SubstitutionProposal" FOR EACH ROW EXECUTE FUNCTION substitution_proposal_parties();

-- The history is append-only.
CREATE TRIGGER evidence_append_only BEFORE UPDATE OR DELETE ON "SubstitutionEvent" FOR EACH ROW EXECUTE FUNCTION evidence_append_only();
CREATE TRIGGER evidence_no_truncate BEFORE TRUNCATE ON "SubstitutionEvent" FOR EACH STATEMENT EXECUTE FUNCTION evidence_append_only();

-- Removed units only grow; a replacement line keeps what it replaces; a line is never deleted while it has proposals (FK).
CREATE FUNCTION order_item_substitution_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."removedQty" < OLD."removedQty" OR NEW."replacesItemId" IS DISTINCT FROM OLD."replacesItemId" OR NEW."substitutionId" IS DISTINCT FROM OLD."substitutionId" THEN
    RAISE EXCEPTION 'Removed quantities only grow and replacement links never change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER order_item_substitution_guard BEFORE UPDATE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION order_item_substitution_guard();
CREATE FUNCTION order_item_replacement_parties() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."replacesItemId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "OrderItem" o JOIN "SubstitutionProposal" s ON s."orderItemId" = o.id
    WHERE o.id = NEW."replacesItemId" AND o."vendorOrderId" = NEW."vendorOrderId" AND s.id = NEW."substitutionId" AND s."kind" = 'REPLACE'
      AND NEW."productId" = s."replacementProductId" AND NEW."qty" = s."replacementQty" AND NEW."unitPricePiasters" = s."newUnitPricePiasters") THEN
    RAISE EXCEPTION 'A replacement line matches its proposal' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER order_item_replacement_parties BEFORE INSERT ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION order_item_replacement_parties();

-- A shop order with lines totals exactly what its lines still hold: sum((qty - removedQty) * unit price). Checked at
-- commit, so lines and totals change together in one transaction.
CREATE FUNCTION vendor_order_lines_total_assert(vendor_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE expected bigint; actual bigint;
BEGIN
  SELECT "itemTotalPiasters" INTO expected FROM "VendorOrder" WHERE id = vendor_id;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM "OrderItem" WHERE "vendorOrderId" = vendor_id) THEN RETURN; END IF;
  SELECT coalesce(sum(("qty" - "removedQty")::bigint * "unitPricePiasters"), 0) INTO actual FROM "OrderItem" WHERE "vendorOrderId" = vendor_id;
  IF expected <> actual THEN RAISE EXCEPTION 'Shop order goods total must equal its remaining lines' USING ERRCODE = '23514'; END IF;
END; $$;
CREATE FUNCTION vendor_order_lines_total_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'VendorOrder' THEN PERFORM vendor_order_lines_total_assert(NEW.id);
  ELSE PERFORM vendor_order_lines_total_assert(NEW."vendorOrderId"); END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER vendor_order_lines_total_consistent AFTER UPDATE OF "itemTotalPiasters" ON "VendorOrder"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION vendor_order_lines_total_check();
CREATE CONSTRAINT TRIGGER vendor_order_lines_total_consistent AFTER UPDATE OF "removedQty" ON "OrderItem"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION vendor_order_lines_total_check();
CREATE CONSTRAINT TRIGGER vendor_order_replacement_total_consistent AFTER INSERT ON "OrderItem"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."replacesItemId" IS NOT NULL) EXECUTE FUNCTION vendor_order_lines_total_check();

-- A shop's goods total changes only while it prepares, before any cash for it is recorded.
CREATE FUNCTION vendor_order_total_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."itemTotalPiasters" IS DISTINCT FROM OLD."itemTotalPiasters"
     AND (OLD."status" NOT IN ('PENDING', 'ACCEPTED', 'PREPARING') OR EXISTS (SELECT 1 FROM "CashLedgerEntry" WHERE "vendorOrderId" = OLD.id)) THEN
    RAISE EXCEPTION 'A shop order goods total is fixed once it is ready or has cash recorded' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER vendor_order_total_window BEFORE UPDATE ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION vendor_order_total_window();

-- The customer's choice is fixed when the order is placed.
CREATE FUNCTION order_substitution_preference_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."substitutionPreference" IS DISTINCT FROM OLD."substitutionPreference" THEN
    RAISE EXCEPTION 'The substitution preference is fixed at checkout' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER order_substitution_preference_fixed BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION order_substitution_preference_fixed();

-- A quoted order's goods total may now follow an applied substitution. It stays bound to its shop orders
-- (order_products_total_consistent) and they to their lines (above). The fee, commission and route stay fixed.
CREATE OR REPLACE FUNCTION protect_quoted_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."quoteId" IS NOT NULL AND ROW(NEW."quoteId",NEW."customerId",NEW."regionId",NEW."destinationText",NEW."destinationLat",NEW."destinationLng",NEW."deliveryFeePiasters",NEW."chosenVehicleType",NEW."routeMeters",NEW."pricingRuleVersion",NEW."commissionBpsSnapshot",NEW."commissionPiasters",NEW."deliveryBy",NEW."locationConsentAt")
    IS DISTINCT FROM ROW(OLD."quoteId",OLD."customerId",OLD."regionId",OLD."destinationText",OLD."destinationLat",OLD."destinationLng",OLD."deliveryFeePiasters",OLD."chosenVehicleType",OLD."routeMeters",OLD."pricingRuleVersion",OLD."commissionBpsSnapshot",OLD."commissionPiasters",OLD."deliveryBy",OLD."locationConsentAt") THEN
    RAISE EXCEPTION 'Quoted order money and route snapshots are immutable' USING ERRCODE='23514';
  END IF; RETURN NEW;
END;
$$;
