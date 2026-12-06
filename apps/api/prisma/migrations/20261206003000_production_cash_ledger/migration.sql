-- Production cash-on-delivery ledger (roadmap F3a). Design and accountant notes: docs/production/LEDGER.md.
-- Tables and enums first (as Prisma generates them), then the rules PostgreSQL enforces whatever the API does:
-- append-only rows, one live row per subject, reversals that exactly cancel one row, real orders only, and parties
-- that match the order. No code writes to these tables yet.

-- CreateEnum
CREATE TYPE "CashLedgerKind" AS ENUM ('MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'CUSTOMER_GOODS_COLLECTION', 'CUSTOMER_FEE_COLLECTION', 'RIDER_COMMISSION_ACCRUAL', 'RIDER_COMMISSION_PAYMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "CashLedgerAnswer" AS ENUM ('CONFIRMED', 'DISPUTED');

-- CreateTable
CREATE TABLE "CashLedgerEntry" (
    "id" TEXT NOT NULL,
    "kind" "CashLedgerKind" NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "amountPiasters" INTEGER NOT NULL,
    "riderId" TEXT NOT NULL,
    "orderId" TEXT,
    "vendorOrderId" TEXT,
    "branchId" TEXT,
    "customerId" TEXT,
    "reversalOfId" TEXT,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "evidenceReference" TEXT,
    "note" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "CashLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashLedgerAcknowledgement" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "answer" "CashLedgerAnswer" NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "note" TEXT,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "CashLedgerAcknowledgement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashLedgerEntry_reversalOfId_key" ON "CashLedgerEntry"("reversalOfId");

-- CreateIndex
CREATE UNIQUE INDEX "CashLedgerEntry_idempotencyKey_key" ON "CashLedgerEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_riderId_recordedAt_id_idx" ON "CashLedgerEntry"("riderId", "recordedAt", "id");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_orderId_recordedAt_id_idx" ON "CashLedgerEntry"("orderId", "recordedAt", "id");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_vendorOrderId_idx" ON "CashLedgerEntry"("vendorOrderId");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_branchId_recordedAt_id_idx" ON "CashLedgerEntry"("branchId", "recordedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CashLedgerAcknowledgement_entryId_key" ON "CashLedgerAcknowledgement"("entryId");

-- CreateIndex
CREATE UNIQUE INDEX "CashLedgerAcknowledgement_idempotencyKey_key" ON "CashLedgerAcknowledgement"("idempotencyKey");

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_vendorOrderId_fkey" FOREIGN KEY ("vendorOrderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "CashLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerAcknowledgement" ADD CONSTRAINT "CashLedgerAcknowledgement_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "CashLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerAcknowledgement" ADD CONSTRAINT "CashLedgerAcknowledgement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------------------------------------------------------------
-- Rules

-- Whole positive piasters in Egyptian pounds; a named actor role.
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_money_valid"
  CHECK ("amountPiasters" > 0 AND "currency" = 'EGP' AND "revision" >= 1 AND btrim("actorRole") <> '' AND btrim("idempotencyKey") <> '');
ALTER TABLE "CashLedgerAcknowledgement" ADD CONSTRAINT "CashLedgerAcknowledgement_actor_valid"
  CHECK (btrim("actorRole") <> '' AND btrim("idempotencyKey") <> '');

-- Which parties each kind names. The Rider is on every row.
ALTER TABLE "CashLedgerEntry" ADD CONSTRAINT "CashLedgerEntry_parties_by_kind" CHECK (
  CASE "kind"
    WHEN 'MERCHANT_GOODS_PAYMENT' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL
    WHEN 'MERCHANT_GOODS_REFUND' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NOT NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL
    WHEN 'CUSTOMER_GOODS_COLLECTION' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NOT NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL
    WHEN 'CUSTOMER_FEE_COLLECTION' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NOT NULL AND "reversalOfId" IS NULL
    WHEN 'RIDER_COMMISSION_ACCRUAL' THEN "orderId" IS NOT NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL
    WHEN 'RIDER_COMMISSION_PAYMENT' THEN "orderId" IS NULL AND "vendorOrderId" IS NULL AND "branchId" IS NULL AND "customerId" IS NULL AND "reversalOfId" IS NULL AND "revision" = 1
    WHEN 'REVERSAL' THEN "reversalOfId" IS NOT NULL
  END
);

-- One live row per subject: the shop's goods payment, refund and customer goods collection per shop order; the fee
-- collection and the commission accrual per order. Revision n+1 is allowed only once revisions 1..n are all reversed
-- (checked by the trigger below); this index stops two writers from recording the same revision at once.
CREATE UNIQUE INDEX "CashLedgerEntry_subject_revision" ON "CashLedgerEntry" ("kind", "orderId", (coalesce("vendorOrderId", '')), "revision")
  WHERE "kind" NOT IN ('RIDER_COMMISSION_PAYMENT', 'REVERSAL');

CREATE FUNCTION cash_ledger_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o RECORD; v RECORD; original RECORD; earlier integer; unreversed integer;
BEGIN
  IF NEW."orderId" IS NOT NULL THEN
    SELECT "isSandbox", "customerId" INTO o FROM "Order" WHERE id = NEW."orderId" FOR SHARE;
    IF o."isSandbox" THEN RAISE EXCEPTION 'The cash ledger records real orders only' USING ERRCODE = '23514'; END IF;
    IF NEW."customerId" IS NOT NULL AND NEW."customerId" <> o."customerId" THEN
      RAISE EXCEPTION 'Cash ledger customer must be the order''s customer' USING ERRCODE = '23514';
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
       OR NEW."branchId" IS DISTINCT FROM original."branchId" OR NEW."customerId" IS DISTINCT FROM original."customerId" THEN
      RAISE EXCEPTION 'A reversal must name the same parties and amount as the row it cancels' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."kind" <> 'RIDER_COMMISSION_PAYMENT' THEN
    SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
      INTO earlier, unreversed
      FROM "CashLedgerEntry" e
     WHERE e."kind" = NEW."kind" AND e."orderId" = NEW."orderId" AND e."vendorOrderId" IS NOT DISTINCT FROM NEW."vendorOrderId";
    IF NEW."revision" <> earlier + 1 OR unreversed > 0 THEN
      RAISE EXCEPTION 'Only one live % per subject: reverse revision % before recording revision %', NEW."kind", earlier, earlier + 1
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_ledger_entry_guard BEFORE INSERT ON "CashLedgerEntry" FOR EACH ROW EXECUTE FUNCTION cash_ledger_entry_guard();

-- Answers: the shop answers its payment or refund, staff answer a commission payment; never the person who recorded it.
CREATE FUNCTION cash_ledger_acknowledgement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e RECORD;
BEGIN
  SELECT "kind", "actorId" INTO e FROM "CashLedgerEntry" WHERE id = NEW."entryId";
  IF e."kind" NOT IN ('MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'RIDER_COMMISSION_PAYMENT') THEN
    RAISE EXCEPTION 'Only shop payments, shop refunds and commission payments are answered' USING ERRCODE = '23514';
  END IF;
  IF NEW."actorId" = e."actorId" THEN
    RAISE EXCEPTION 'A cash ledger row is answered by the other party, not by whoever recorded it' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_ledger_acknowledgement_guard BEFORE INSERT ON "CashLedgerAcknowledgement" FOR EACH ROW EXECUTE FUNCTION cash_ledger_acknowledgement_guard();

-- Append-only, whoever is connected. (The API's login also has no UPDATE or DELETE here: deploy/db/grants.sql.)
CREATE FUNCTION cash_ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Cash ledger rows are append-only (%); record a REVERSAL instead', TG_OP USING ERRCODE = '55000';
END $$;
CREATE TRIGGER cash_ledger_entry_append_only BEFORE UPDATE OR DELETE ON "CashLedgerEntry" FOR EACH ROW EXECUTE FUNCTION cash_ledger_append_only();
CREATE TRIGGER cash_ledger_entry_no_truncate BEFORE TRUNCATE ON "CashLedgerEntry" FOR EACH STATEMENT EXECUTE FUNCTION cash_ledger_append_only();
CREATE TRIGGER cash_ledger_acknowledgement_append_only BEFORE UPDATE OR DELETE ON "CashLedgerAcknowledgement" FOR EACH ROW EXECUTE FUNCTION cash_ledger_append_only();
CREATE TRIGGER cash_ledger_acknowledgement_no_truncate BEFORE TRUNCATE ON "CashLedgerAcknowledgement" FOR EACH STATEMENT EXECUTE FUNCTION cash_ledger_append_only();

-- Once money is recorded against an order, the facts the ledger relies on stay fixed: the order stays real and keeps
-- its customer; its shop orders keep their order and branch.
CREATE FUNCTION cash_ledger_subject_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Order' THEN
    IF EXISTS (SELECT 1 FROM "CashLedgerEntry" WHERE "orderId" = OLD.id) THEN
      RAISE EXCEPTION 'Order has cash ledger rows: its sandbox flag and customer cannot change' USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM "CashLedgerEntry" WHERE "vendorOrderId" = OLD.id) THEN
    RAISE EXCEPTION 'Shop order has cash ledger rows: its order and branch cannot change' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_ledger_order_fence BEFORE UPDATE OF "isSandbox", "customerId" ON "Order" FOR EACH ROW
  WHEN (OLD."isSandbox" IS DISTINCT FROM NEW."isSandbox" OR OLD."customerId" IS DISTINCT FROM NEW."customerId")
  EXECUTE FUNCTION cash_ledger_subject_fence();
CREATE TRIGGER cash_ledger_vendor_order_fence BEFORE UPDATE OF "orderId", "branchId" ON "VendorOrder" FOR EACH ROW
  WHEN (OLD."orderId" IS DISTINCT FROM NEW."orderId" OR OLD."branchId" IS DISTINCT FROM NEW."branchId")
  EXECUTE FUNCTION cash_ledger_subject_fence();

-- A Rider's position from the ledger alone, each reversal subtracted from the kind it cancels. Positive
-- net_cash_piasters is cash the Rider holds from customers beyond what was paid to shops and to the platform.
CREATE FUNCTION tayarak_cash_ledger_rider_position(p_rider text)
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
    SELECT coalesce(sum(amount) FILTER (WHERE kind = 'MERCHANT_GOODS_PAYMENT'), 0)::bigint AS paid,
           coalesce(sum(amount) FILTER (WHERE kind = 'MERCHANT_GOODS_REFUND'), 0)::bigint AS refunded,
           coalesce(sum(amount) FILTER (WHERE kind = 'CUSTOMER_GOODS_COLLECTION'), 0)::bigint AS goods,
           coalesce(sum(amount) FILTER (WHERE kind = 'CUSTOMER_FEE_COLLECTION'), 0)::bigint AS fees,
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_COMMISSION_ACCRUAL'), 0)::bigint AS accrued,
           coalesce(sum(amount) FILTER (WHERE kind = 'RIDER_COMMISSION_PAYMENT'), 0)::bigint AS commission_paid
      FROM signed
  )
  SELECT paid, refunded, goods, fees, accrued, commission_paid,
         goods + fees + refunded - paid - commission_paid, accrued - commission_paid
    FROM totals
$$;
