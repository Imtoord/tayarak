-- One staff member is enough for money (owner, 25 December 2026: "it does not need two to confirm, there is only one").
-- Until now PostgreSQL refused a confirmation or a decision by whoever recorded or asked. The same person may do it now:
-- a shop's or a Rider's payment to the platform, a waiver, a reversal, a Rider fault, a refused purchase paid back.
-- Everything else in these rules is as it was: who did each step stays on the row and in the audit log, rows are only
-- added, and money paid to a customer, a shop or a Rider is still answered by the person who received it, never by whoever
-- recorded it. No row changes.

-- DROP reviewed: both checks are added again at once without the clause about two different people; no data is involved.
ALTER TABLE "CashLedgerReversalRequest" DROP CONSTRAINT "CashLedgerReversalRequest_decision_valid";
ALTER TABLE "CashLedgerReversalRequest" ADD CONSTRAINT "CashLedgerReversalRequest_decision_valid" CHECK (
  btrim("reason") <> ''
  AND (("decidedById" IS NULL) = ("decidedAt" IS NULL) AND ("decidedAt" IS NULL) = ("approved" IS NULL))
  AND ("reversalId" IS NULL OR "approved")
);
ALTER TABLE "RiderFaultCase" DROP CONSTRAINT "RiderFaultCase_valid";
ALTER TABLE "RiderFaultCase" ADD CONSTRAINT "RiderFaultCase_valid" CHECK (
  ("orderId" IS NULL) <> ("anythingOrderId" IS NULL)
  AND ("liveReturnCaseId" IS NULL OR "orderId" IS NOT NULL)
  AND "feePiasters" > 0 AND btrim("reason") <> ''
  AND (("decidedById" IS NULL) = ("decidedAt" IS NULL) AND ("decidedAt" IS NULL) = ("approved" IS NULL))
  AND ("chargeEntryId" IS NULL OR "approved")
  AND ("approved" IS NOT TRUE OR "chargeEntryId" IS NOT NULL)
);

-- 20261212900200_money_gaps's guard, without the second person in a fault charge and in a refused purchase paid back.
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

  -- A fault charge: an open fault case on this delivery and Rider, at its fee; the fee is the one this Rider collected.
  IF NEW."kind" = 'RIDER_FAULT_CHARGE' THEN
    IF NOT EXISTS (SELECT 1 FROM "RiderFaultCase" f WHERE f."decidedAt" IS NULL AND f."riderId" = NEW."riderId" AND f."feePiasters" = NEW."amountPiasters"
                   AND f."orderId" IS NOT DISTINCT FROM NEW."orderId" AND f."anythingOrderId" IS NOT DISTINCT FROM NEW."anythingOrderId") THEN
      RAISE EXCEPTION 'A fault charge needs an open fault case' USING ERRCODE = '23514';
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

  -- A refused purchase paid back: staff confirmed the refusal, the amount is the receipt and the Rider's purchase stands.
  IF NEW."kind" = 'ANYTHING_REFUSAL_REIMBURSEMENT' THEN
    IF NOT EXISTS (SELECT 1 FROM "AnythingRefusal" f WHERE f."anythingOrderId" = NEW."anythingOrderId" AND f."receiptPiasters" = NEW."amountPiasters") THEN
      RAISE EXCEPTION 'A reimbursement needs a confirmed refusal, at the receipt amount' USING ERRCODE = '23514';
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

-- The same migration's guard of answers: a payment to the platform may be confirmed by the staff member who recorded it.
CREATE OR REPLACE FUNCTION cash_ledger_acknowledgement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e RECORD; receiver text;
BEGIN
  SELECT "kind", "actorId", "customerId", "riderId" INTO e FROM "CashLedgerEntry" WHERE id = NEW."entryId";
  IF e."kind" NOT IN ('MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'RIDER_COMMISSION_PAYMENT', 'SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND', 'RIDER_CHARGE_PAYMENT', 'ANYTHING_REFUSAL_REIMBURSEMENT') THEN
    RAISE EXCEPTION 'Only shop payments, shop refunds, refunds to customers, reimbursements and payments to the platform are answered' USING ERRCODE = '23514';
  END IF;
  IF NEW."actorId" = e."actorId" AND e."kind" NOT IN ('RIDER_COMMISSION_PAYMENT', 'RIDER_CHARGE_PAYMENT') THEN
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

-- 20261225210000_shop_commission's guard of answers, without the second person.
CREATE OR REPLACE FUNCTION shop_commission_answer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e RECORD;
BEGIN
  SELECT "kind", "branchId" INTO e FROM "ShopCommissionEntry" WHERE "id" = NEW."entryId";
  PERFORM 1 FROM "VendorBranch" WHERE "id" = e."branchId" FOR NO KEY UPDATE;
  IF e."kind" NOT IN ('PAYMENT', 'WAIVER', 'REVERSAL') THEN RAISE EXCEPTION 'Only a payment, a waiver or a reversal is answered' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM "ShopCommissionEntry" r LEFT JOIN "ShopCommissionAnswer" a ON a."entryId" = r."id" WHERE r."reversalOfId" = NEW."entryId" AND a."answer" IS DISTINCT FROM 'DISPUTED') THEN
    RAISE EXCEPTION 'This row is being reversed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
