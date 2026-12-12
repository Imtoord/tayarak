-- Money gaps after delivery (docs/production/LEDGER.md, "Refunds, Rider fault and refused purchases"; owner decisions
-- D4 and D19, 12 December 2026). Tables as Prisma generates them, then the rules PostgreSQL enforces whatever the API does:
--
-- 1. SHOP_CUSTOMER_REFUND: the shop pays the customer back the goods principal of one accepted return, after it has the
--    goods back. It names the return case, its order, shop part, branch and customer; the amount is the case's goods
--    value; the customer (or staff with evidence) confirms it. It is not the Rider's cash: the Rider named is the one who
--    delivered, for the trail, and the Rider's position ignores the row.
-- 2. RIDER_FAULT_CHARGE / CUSTOMER_FEE_REFUND / RIDER_CHARGE_PAYMENT: one staff member says the Rider was at fault, a
--    different finance staff member approves (RiderFaultCase); only then is the delivery fee charged to the Rider (owed to
--    the platform, no cash moves), and only then may finance record paying the customer back that fee. The Rider pays
--    charges with their own payment kind, confirmed by a second staff member, never mixed with commission.
-- 3. ANYTHING_REFUSAL_REIMBURSEMENT: once support confirmed a refused order-anything purchase (AnythingRefusal, written
--    once), finance pays the Rider back the receipt amount; never the staff member who confirmed the refusal.
--
-- Every existing kind keeps exactly its old rules and names no return case.
--
-- Rollback (before any new row exists): drop RiderFaultCase and AnythingRefusal, CashLedgerEntry."liveReturnCaseId" and
-- the three User."orderingPaused*" columns; restore cash_ledger_entry_guard, tayarak_cash_ledger_rider_position and
-- CashLedgerEntry_parties_by_kind from 20261210200100_anything_orders, cash_ledger_acknowledgement_guard and
-- CashLedgerEntry_subject_revision from 20261206003000_production_cash_ledger. The five enum values stay (PostgreSQL
-- cannot drop enum values); no row uses them.

-- AlterTable
ALTER TABLE "CashLedgerEntry" ADD COLUMN     "liveReturnCaseId" TEXT;

ALTER TABLE "User" ADD COLUMN     "orderingPausedAt" TIMESTAMPTZ(3),
ADD COLUMN     "orderingPausedReason" TEXT,
ADD COLUMN     "orderingPausedRegionId" TEXT;

-- CreateTable
CREATE TABLE "RiderFaultCase" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "riderId" TEXT NOT NULL,
    "orderId" TEXT,
    "anythingOrderId" TEXT,
    "liveReturnCaseId" TEXT,
    "supportTicketId" TEXT,
    "feePiasters" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "approved" BOOLEAN,
    "decisionNote" TEXT,
    "chargeEntryId" TEXT,

    CONSTRAINT "RiderFaultCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnythingRefusal" (
    "id" TEXT NOT NULL,
    "anythingOrderId" TEXT NOT NULL,
    "supportTicketId" TEXT,
    "receiptPiasters" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "decidedById" TEXT NOT NULL,
    "decidedRole" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),

    CONSTRAINT "AnythingRefusal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RiderFaultCase_chargeEntryId_key" ON "RiderFaultCase"("chargeEntryId");

-- CreateIndex
CREATE INDEX "RiderFaultCase_regionId_decidedAt_idx" ON "RiderFaultCase"("regionId", "decidedAt");

-- CreateIndex
CREATE INDEX "RiderFaultCase_orderId_idx" ON "RiderFaultCase"("orderId");

-- CreateIndex
CREATE INDEX "RiderFaultCase_anythingOrderId_idx" ON "RiderFaultCase"("anythingOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "AnythingRefusal_anythingOrderId_key" ON "AnythingRefusal"("anythingOrderId");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_liveReturnCaseId_idx" ON "CashLedgerEntry"("liveReturnCaseId");

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_liveReturnCaseId_fkey" FOREIGN KEY ("liveReturnCaseId") REFERENCES "LiveReturnCase"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_liveReturnCaseId_fkey" FOREIGN KEY ("liveReturnCaseId") REFERENCES "LiveReturnCase"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_chargeEntryId_fkey" FOREIGN KEY ("chargeEntryId") REFERENCES "CashLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AnythingRefusal" ADD CONSTRAINT "AnythingRefusal_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AnythingRefusal" ADD CONSTRAINT "AnythingRefusal_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ---------------------------------------------------------------------------------------------------------------------
-- Rules: who pauses, and the two decision tables.

ALTER TABLE "User" ADD CONSTRAINT "User_ordering_pause_valid" CHECK (
  ("orderingPausedAt" IS NULL) = ("orderingPausedReason" IS NULL) AND ("orderingPausedReason" IS NULL OR btrim("orderingPausedReason") <> '')
);

-- A fault names exactly one delivery (an order or a request), a positive fee and a reason; the decider is never the
-- requester; a decision is all or nothing; only an approval names the charge; one open case per delivery.
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_valid" CHECK (
  ("orderId" IS NULL) <> ("anythingOrderId" IS NULL)
  AND ("liveReturnCaseId" IS NULL OR "orderId" IS NOT NULL)
  AND "feePiasters" > 0 AND btrim("reason") <> ''
  AND ("decidedById" IS NULL OR "decidedById" <> "requestedById")
  AND (("decidedById" IS NULL) = ("decidedAt" IS NULL) AND ("decidedAt" IS NULL) = ("approved" IS NULL))
  AND ("chargeEntryId" IS NULL OR "approved")
  AND ("approved" IS NOT TRUE OR "chargeEntryId" IS NOT NULL)
);
CREATE UNIQUE INDEX "RiderFaultCase_one_open_per_order" ON "RiderFaultCase" ("orderId") WHERE "decidedAt" IS NULL AND "orderId" IS NOT NULL;
CREATE UNIQUE INDEX "RiderFaultCase_one_open_per_request" ON "RiderFaultCase" ("anythingOrderId") WHERE "decidedAt" IS NULL AND "anythingOrderId" IS NOT NULL;

CREATE FUNCTION rider_fault_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Rider fault cases are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."decidedAt" IS NOT NULL OR NEW."regionId" <> OLD."regionId" OR NEW."riderId" <> OLD."riderId"
     OR NEW."orderId" IS DISTINCT FROM OLD."orderId" OR NEW."anythingOrderId" IS DISTINCT FROM OLD."anythingOrderId"
     OR NEW."liveReturnCaseId" IS DISTINCT FROM OLD."liveReturnCaseId" OR NEW."supportTicketId" IS DISTINCT FROM OLD."supportTicketId"
     OR NEW."feePiasters" <> OLD."feePiasters" OR NEW."reason" <> OLD."reason" OR NEW."requestedById" <> OLD."requestedById" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'A Rider fault case is decided once and never edited' USING ERRCODE = '55000';
  END IF;
  IF NEW."chargeEntryId" IS NOT NULL THEN
    SELECT * INTO c FROM "CashLedgerEntry" WHERE id = NEW."chargeEntryId";
    IF c."kind" IS DISTINCT FROM 'RIDER_FAULT_CHARGE' OR c."riderId" <> NEW."riderId" OR c."amountPiasters" <> NEW."feePiasters"
       OR c."orderId" IS DISTINCT FROM NEW."orderId" OR c."anythingOrderId" IS DISTINCT FROM NEW."anythingOrderId" THEN
      RAISE EXCEPTION 'An approval must name the fault charge of this delivery' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rider_fault_case_guard BEFORE UPDATE OR DELETE ON "RiderFaultCase" FOR EACH ROW EXECUTE FUNCTION rider_fault_case_guard();
CREATE TRIGGER rider_fault_case_no_truncate BEFORE TRUNCATE ON "RiderFaultCase" FOR EACH STATEMENT EXECUTE FUNCTION cash_ledger_append_only();

-- A refusal is written once, for a request whose goods were bought, at the receipt amount.
ALTER TABLE "AnythingRefusal" ADD CONSTRAINT "AnythingRefusal_valid" CHECK ("receiptPiasters" > 0 AND btrim("note") <> '' AND btrim("decidedRole") <> '');
CREATE FUNCTION anything_refusal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a RECORD;
BEGIN
  SELECT "receiptPiasters", "riderId" INTO a FROM "AnythingOrder" WHERE id = NEW."anythingOrderId" FOR SHARE;
  IF a."riderId" IS NULL OR a."receiptPiasters" IS DISTINCT FROM NEW."receiptPiasters" THEN
    RAISE EXCEPTION 'A refusal names a bought request and its receipt amount' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER anything_refusal_guard BEFORE INSERT ON "AnythingRefusal" FOR EACH ROW EXECUTE FUNCTION anything_refusal_guard();
CREATE TRIGGER anything_refusal_append_only BEFORE UPDATE OR DELETE ON "AnythingRefusal" FOR EACH ROW EXECUTE FUNCTION evidence_append_only();
CREATE TRIGGER anything_refusal_no_truncate BEFORE TRUNCATE ON "AnythingRefusal" FOR EACH STATEMENT EXECUTE FUNCTION evidence_append_only();


-- ---------------------------------------------------------------------------------------------------------------------
-- Rules: the cash ledger.

-- DROP reviewed: replaces CashLedgerEntry_parties_by_kind with the same rule for every existing kind (now also naming no return case) plus the five new kinds; no row or column is removed.
ALTER TABLE "CashLedgerEntry" DROP CONSTRAINT "CashLedgerEntry_parties_by_kind";
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_parties_by_kind" CHECK (
  CASE "kind"
    WHEN 'MERCHANT_GOODS_PAYMENT' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'MERCHANT_GOODS_REFUND' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'CUSTOMER_GOODS_COLLECTION' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'CUSTOMER_FEE_COLLECTION' THEN ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'RIDER_COMMISSION_ACCRUAL' THEN ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'RIDER_COMMISSION_PAYMENT' THEN "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL AND "liveReturnCaseId" IS NULL AND "revision" = 1
    WHEN 'REVERSAL' THEN "reversalOfId" IS NOT NULL
    WHEN 'ANYTHING_GOODS_PURCHASE' THEN "anythingOrderId" IS NOT NULL AND "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'ANYTHING_GOODS_COLLECTION' THEN "anythingOrderId" IS NOT NULL AND "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'SHOP_CUSTOMER_REFUND' THEN "liveReturnCaseId" IS NOT NULL AND "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL
    WHEN 'RIDER_FAULT_CHARGE' THEN ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'CUSTOMER_FEE_REFUND' THEN ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
    WHEN 'RIDER_CHARGE_PAYMENT' THEN "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "anythingOrderId" IS NULL AND "liveReturnCaseId" IS NULL AND "revision" = 1
    WHEN 'ANYTHING_REFUSAL_REIMBURSEMENT' THEN "anythingOrderId" IS NOT NULL AND "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "liveReturnCaseId" IS NULL
  END
);

-- One live row per subject. A shop part can have several returns over time, so a shop's refund to the customer is
-- counted per return case, not per shop part; charge payments, like commission payments, are not limited.
-- DROP reviewed: recreates CashLedgerEntry_subject_revision without the rows that name a return case and without charge payments; it only narrows which rows the index covers, and the new index below covers return cases.
DROP INDEX "CashLedgerEntry_subject_revision";
CREATE UNIQUE INDEX "CashLedgerEntry_subject_revision" ON "CashLedgerEntry" ("kind", "orderId", (coalesce("vendorOrderId", '')), "revision")
  WHERE "kind" NOT IN ('RIDER_COMMISSION_PAYMENT', 'RIDER_CHARGE_PAYMENT', 'REVERSAL') AND "liveReturnCaseId" IS NULL;
CREATE UNIQUE INDEX "CashLedgerEntry_return_subject_revision" ON "CashLedgerEntry" ("kind", "liveReturnCaseId", "revision")
  WHERE "liveReturnCaseId" IS NOT NULL AND "kind" <> 'REVERSAL';

-- 20261210200100's guard, plus: a return case as a subject, and the preconditions of each new kind.
CREATE OR REPLACE FUNCTION cash_ledger_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o RECORD; v RECORD; a RECORD; rc RECORD; original RECORD; earlier integer; unreversed integer;
BEGIN
  IF NEW."orderId" IS NOT NULL THEN
    SELECT "isSandbox", "customerId" INTO o FROM "Order" WHERE id = NEW."orderId" FOR SHARE;
    IF o."isSandbox" THEN RAISE EXCEPTION 'The cash ledger records real orders only' USING ERRCODE = '23514'; END IF;
    IF NEW."customerId" IS NOT NULL AND NEW."customerId" <> o."customerId" THEN
      RAISE EXCEPTION 'Cash ledger customer must be the order''s customer' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."anythingOrderId" IS NOT NULL THEN
    SELECT "customerId", "riderId", "receiptPiasters" INTO a FROM "AnythingOrder" WHERE id = NEW."anythingOrderId" FOR SHARE;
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
       OR NEW."anythingOrderId" IS DISTINCT FROM original."anythingOrderId" OR NEW."liveReturnCaseId" IS DISTINCT FROM original."liveReturnCaseId" THEN
      RAISE EXCEPTION 'A reversal must name the same parties and amount as the row it cancels' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- A shop's refund to the customer: the case of this shop part and customer, goods back at the shop, its exact value,
  -- and the Rider who collected that shop's goods named for the trail.
  IF NEW."kind" = 'SHOP_CUSTOMER_REFUND' THEN
    SELECT "vendorOrderId", "customerId", "state", "goodsPiasters" INTO rc FROM "LiveReturnCase" WHERE id = NEW."liveReturnCaseId" FOR SHARE;
    IF rc."vendorOrderId" <> NEW."vendorOrderId" OR rc."customerId" <> NEW."customerId" THEN
      RAISE EXCEPTION 'A refund names the return''s shop part and customer' USING ERRCODE = '23514';
    END IF;
    IF rc."state" <> 'RECEIVED' THEN RAISE EXCEPTION 'The shop refunds only after it has the goods back' USING ERRCODE = '23514'; END IF;
    IF NEW."amountPiasters" <> rc."goodsPiasters" THEN RAISE EXCEPTION 'A refund is the value of the goods returned' USING ERRCODE = '23514'; END IF;
    IF NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" e WHERE e."kind" = 'CUSTOMER_GOODS_COLLECTION' AND e."vendorOrderId" = NEW."vendorOrderId" AND e."riderId" = NEW."riderId"
                   AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id)) THEN
      RAISE EXCEPTION 'A refund names the Rider who collected these goods' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- A fault charge: an open fault case on this delivery and Rider, at its fee, approved by someone other than the asker;
  -- the fee is the one this Rider collected.
  IF NEW."kind" = 'RIDER_FAULT_CHARGE' THEN
    IF NOT EXISTS (SELECT 1 FROM "RiderFaultCase" f WHERE f."decidedAt" IS NULL AND f."riderId" = NEW."riderId" AND f."feePiasters" = NEW."amountPiasters"
                   AND f."orderId" IS NOT DISTINCT FROM NEW."orderId" AND f."anythingOrderId" IS NOT DISTINCT FROM NEW."anythingOrderId" AND f."requestedById" <> NEW."actorId") THEN
      RAISE EXCEPTION 'A fault charge needs an open fault case decided by a second staff member' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."kind" IN ('RIDER_FAULT_CHARGE', 'CUSTOMER_FEE_REFUND') THEN
    IF NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" e WHERE e."kind" = CASE WHEN NEW."kind" = 'RIDER_FAULT_CHARGE' THEN 'CUSTOMER_FEE_COLLECTION'::"CashLedgerKind" ELSE 'RIDER_FAULT_CHARGE'::"CashLedgerKind" END
                   AND e."riderId" = NEW."riderId" AND e."amountPiasters" = NEW."amountPiasters"
                   AND e."orderId" IS NOT DISTINCT FROM NEW."orderId" AND e."anythingOrderId" IS NOT DISTINCT FROM NEW."anythingOrderId"
                   AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id)) THEN
      RAISE EXCEPTION 'A fault charge follows the Rider''s fee collection, and a fee refund follows the fault charge, at the same amount' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- A refused purchase paid back: support confirmed the refusal, the amount is the receipt, the Rider's purchase stands,
  -- and the staff member paying is not the one who confirmed the refusal.
  IF NEW."kind" = 'ANYTHING_REFUSAL_REIMBURSEMENT' THEN
    IF NOT EXISTS (SELECT 1 FROM "AnythingRefusal" f WHERE f."anythingOrderId" = NEW."anythingOrderId" AND f."receiptPiasters" = NEW."amountPiasters" AND f."decidedById" <> NEW."actorId") THEN
      RAISE EXCEPTION 'A reimbursement needs a refusal confirmed by another staff member, at the receipt amount' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" e WHERE e."kind" = 'ANYTHING_GOODS_PURCHASE' AND e."anythingOrderId" = NEW."anythingOrderId" AND e."riderId" = NEW."riderId"
                   AND e."amountPiasters" = NEW."amountPiasters" AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id)) THEN
      RAISE EXCEPTION 'A reimbursement pays back the Rider''s recorded purchase' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM "CashLedgerEntry" e WHERE e."kind" = 'ANYTHING_GOODS_COLLECTION' AND e."anythingOrderId" = NEW."anythingOrderId"
               AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id)) THEN
      RAISE EXCEPTION 'The customer paid for these goods; nothing to reimburse' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."kind" NOT IN ('RIDER_COMMISSION_PAYMENT', 'RIDER_CHARGE_PAYMENT') THEN
    IF NEW."liveReturnCaseId" IS NOT NULL THEN
      SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
        INTO earlier, unreversed
        FROM "CashLedgerEntry" e
       WHERE e."kind" = NEW."kind" AND e."liveReturnCaseId" = NEW."liveReturnCaseId";
    ELSIF NEW."anythingOrderId" IS NOT NULL THEN
      SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
        INTO earlier, unreversed
        FROM "CashLedgerEntry" e
       WHERE e."kind" = NEW."kind" AND e."anythingOrderId" = NEW."anythingOrderId";
    ELSE
      SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
        INTO earlier, unreversed
        FROM "CashLedgerEntry" e
       WHERE e."kind" = NEW."kind" AND e."orderId" = NEW."orderId" AND e."vendorOrderId" IS NOT DISTINCT FROM NEW."vendorOrderId" AND e."liveReturnCaseId" IS NULL;
    END IF;
    IF NEW."revision" <> earlier + 1 OR unreversed > 0 THEN
      RAISE EXCEPTION 'Only one live % per subject: reverse revision % before recording revision %', NEW."kind", earlier, earlier + 1
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Answers: as before, plus the receiving party of each new cash movement. The customer answers a refund to them, the
-- Rider answers a reimbursement to them; staff may answer for them only with a written note (the evidence, for example
-- "customer confirmed by phone, call 14:05"). A charge payment is answered by a second staff member. Never by whoever
-- recorded the row.
CREATE OR REPLACE FUNCTION cash_ledger_acknowledgement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e RECORD; receiver text;
BEGIN
  SELECT "kind", "actorId", "customerId", "riderId" INTO e FROM "CashLedgerEntry" WHERE id = NEW."entryId";
  IF e."kind" NOT IN ('MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'RIDER_COMMISSION_PAYMENT', 'SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND', 'RIDER_CHARGE_PAYMENT', 'ANYTHING_REFUSAL_REIMBURSEMENT') THEN
    RAISE EXCEPTION 'Only shop payments, shop refunds, refunds to customers, reimbursements and payments to the platform are answered' USING ERRCODE = '23514';
  END IF;
  IF NEW."actorId" = e."actorId" THEN
    RAISE EXCEPTION 'A cash ledger row is answered by the other party, not by whoever recorded it' USING ERRCODE = '23514';
  END IF;
  IF e."kind" IN ('SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND', 'ANYTHING_REFUSAL_REIMBURSEMENT') THEN
    receiver := CASE WHEN e."kind" = 'ANYTHING_REFUSAL_REIMBURSEMENT' THEN (SELECT "userId" FROM "Rider" WHERE id = e."riderId") ELSE e."customerId" END;
    IF NEW."actorId" IS DISTINCT FROM receiver AND (NEW."actorRole" NOT IN ('SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN') OR NEW."note" IS NULL OR btrim(NEW."note") = '') THEN
      RAISE EXCEPTION 'The person who received the money answers, or staff with written evidence' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 20261210200100's position, with three new kinds that are the Rider's: a refused purchase paid back counts as cash in;
-- a fault charge is owed to the platform (no cash moves) and a charge payment is cash out. A shop's refund to the
-- customer and the platform's fee refund to the customer are not the Rider's cash and are not counted. New columns are
-- added at the end, so the readers keep working; the function is recreated because its columns change.
-- DROP reviewed: tayarak_cash_ledger_rider_position is recreated at once with the same columns plus three new ones at the end; no data is involved.
DROP FUNCTION tayarak_cash_ledger_rider_position(text);
CREATE FUNCTION tayarak_cash_ledger_rider_position(p_rider text)
RETURNS TABLE (
  goods_paid_to_shops_piasters bigint, goods_refunded_by_shops_piasters bigint, goods_collected_piasters bigint,
  fees_collected_piasters bigint, commission_accrued_piasters bigint, commission_paid_piasters bigint,
  net_cash_piasters bigint, commission_outstanding_piasters bigint,
  refusals_reimbursed_piasters bigint, fault_charges_piasters bigint, charges_paid_piasters bigint, charges_outstanding_piasters bigint)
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
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_COMMISSION_PAYMENT'), 0)::bigint AS commission_paid,
           coalesce(sum(amount) FILTER (WHERE kind = 'ANYTHING_REFUSAL_REIMBURSEMENT'), 0)::bigint AS reimbursed,
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_FAULT_CHARGE'), 0)::bigint AS charged,
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_CHARGE_PAYMENT'), 0)::bigint AS charges_paid
      FROM signed
  )
  SELECT paid, refunded, goods, fees, accrued, commission_paid,
         goods + fees + refunded + reimbursed - paid - commission_paid - charges_paid, accrued - commission_paid,
         reimbursed, charged, charges_paid, charged - charges_paid
    FROM totals
$$;
