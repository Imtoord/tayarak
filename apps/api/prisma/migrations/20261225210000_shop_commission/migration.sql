-- The commission of the shops (docs/production/SHOP_COMMISSION.md; owner, 25 December 2026).
--
-- 1. ShopCommissionRate: each shop branch has its own percentage, in versions that are only added. No row means 0 %.
-- 2. VendorOrder."commissionBpsSnapshot": the percentage of the moment the customer ordered. It never changes after that.
-- 3. ShopCommissionEntry and ShopCommissionAnswer: what each shop owes the platform and what it paid. Append-only, and
--    apart from the Riders' cash (CashLedgerEntry), which this migration does not touch.
--
-- Every shop starts at 0 %, so nothing is owed on any order placed before staff set a percentage.
-- Rollback (before any row exists): drop the three tables, the functions below, the trigger and the column on VendorOrder, and the enum.

-- CreateEnum
CREATE TYPE "ShopCommissionKind" AS ENUM ('ACCRUAL', 'RETURN_CREDIT', 'RETURN_CREDIT_UNDONE', 'PAYMENT', 'WAIVER', 'REVERSAL');

-- AlterTable
ALTER TABLE "VendorOrder" ADD COLUMN     "commissionBpsSnapshot" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ShopCommissionRate" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "commissionBps" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "setById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),

    CONSTRAINT "ShopCommissionRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopCommissionEntry" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "kind" "ShopCommissionKind" NOT NULL,
    "amountPiasters" INTEGER NOT NULL,
    "goodsPiasters" INTEGER,
    "commissionBps" INTEGER,
    "vendorOrderId" TEXT,
    "reversalOfId" TEXT,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "evidenceReference" TEXT,
    "note" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "ShopCommissionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopCommissionAnswer" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "answer" "CashLedgerAnswer" NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "note" TEXT,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "ShopCommissionAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopCommissionRate_branchId_version_key" ON "ShopCommissionRate"("branchId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ShopCommissionEntry_idempotencyKey_key" ON "ShopCommissionEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ShopCommissionEntry_branchId_recordedAt_id_idx" ON "ShopCommissionEntry"("branchId", "recordedAt", "id");

-- CreateIndex
CREATE INDEX "ShopCommissionEntry_vendorOrderId_idx" ON "ShopCommissionEntry"("vendorOrderId");

-- CreateIndex
CREATE INDEX "ShopCommissionEntry_reversalOfId_idx" ON "ShopCommissionEntry"("reversalOfId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopCommissionAnswer_entryId_key" ON "ShopCommissionAnswer"("entryId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopCommissionAnswer_idempotencyKey_key" ON "ShopCommissionAnswer"("idempotencyKey");

-- AddForeignKey
ALTER TABLE "ShopCommissionRate" ADD CONSTRAINT "ShopCommissionRate_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionRate" ADD CONSTRAINT "ShopCommissionRate_setById_fkey" FOREIGN KEY ("setById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionEntry" ADD CONSTRAINT "ShopCommissionEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionEntry" ADD CONSTRAINT "ShopCommissionEntry_vendorOrderId_fkey" FOREIGN KEY ("vendorOrderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionEntry" ADD CONSTRAINT "ShopCommissionEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "ShopCommissionEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionEntry" ADD CONSTRAINT "ShopCommissionEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionAnswer" ADD CONSTRAINT "ShopCommissionAnswer_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "ShopCommissionEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ShopCommissionAnswer" ADD CONSTRAINT "ShopCommissionAnswer_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------------------------------------------------------------------------------------------------------------------
-- Rules PostgreSQL holds whatever the API does.

ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_commission_valid" CHECK ("commissionBpsSnapshot" BETWEEN 0 AND 10000);
ALTER TABLE "ShopCommissionRate" ADD CONSTRAINT "ShopCommissionRate_valid" CHECK ("version" > 0 AND "commissionBps" BETWEEN 0 AND 10000 AND btrim("reason") <> '');
ALTER TABLE "ShopCommissionEntry" ADD CONSTRAINT "ShopCommissionEntry_valid" CHECK (
  "amountPiasters" > 0
  AND ("kind" = 'ACCRUAL') = ("goodsPiasters" IS NOT NULL AND "commissionBps" IS NOT NULL)
  AND ("kind" = 'ACCRUAL' OR ("goodsPiasters" IS NULL AND "commissionBps" IS NULL))
  AND ("kind" IN ('ACCRUAL', 'RETURN_CREDIT', 'RETURN_CREDIT_UNDONE')) = ("vendorOrderId" IS NOT NULL)
  AND ("kind" = 'REVERSAL') = ("reversalOfId" IS NOT NULL)
  AND ("kind" <> 'PAYMENT' OR btrim(coalesce("evidenceReference", '')) <> '')
  AND ("kind" NOT IN ('WAIVER', 'REVERSAL') OR btrim(coalesce("note", '')) <> '')
);
CREATE UNIQUE INDEX "ShopCommissionEntry_one_accrual" ON "ShopCommissionEntry" ("vendorOrderId") WHERE "kind" = 'ACCRUAL';

CREATE FUNCTION shop_commission_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are only added, never changed or removed', TG_TABLE_NAME USING ERRCODE = '55000';
END $$;
CREATE TRIGGER shop_commission_rate_kept BEFORE UPDATE OR DELETE ON "ShopCommissionRate" FOR EACH ROW EXECUTE FUNCTION shop_commission_kept();
CREATE TRIGGER shop_commission_rate_no_truncate BEFORE TRUNCATE ON "ShopCommissionRate" FOR EACH STATEMENT EXECUTE FUNCTION shop_commission_kept();
CREATE TRIGGER shop_commission_entry_kept BEFORE UPDATE OR DELETE ON "ShopCommissionEntry" FOR EACH ROW EXECUTE FUNCTION shop_commission_kept();
CREATE TRIGGER shop_commission_entry_no_truncate BEFORE TRUNCATE ON "ShopCommissionEntry" FOR EACH STATEMENT EXECUTE FUNCTION shop_commission_kept();
CREATE TRIGGER shop_commission_answer_kept BEFORE UPDATE OR DELETE ON "ShopCommissionAnswer" FOR EACH ROW EXECUTE FUNCTION shop_commission_kept();
CREATE TRIGGER shop_commission_answer_no_truncate BEFORE TRUNCATE ON "ShopCommissionAnswer" FOR EACH STATEMENT EXECUTE FUNCTION shop_commission_kept();

CREATE FUNCTION vendor_order_commission_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."commissionBpsSnapshot" <> OLD."commissionBpsSnapshot" THEN RAISE EXCEPTION 'The commission percentage of a placed order is fixed' USING ERRCODE = '55000'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER vendor_order_commission_fixed BEFORE UPDATE OF "commissionBpsSnapshot" ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION vendor_order_commission_fixed();

-- An accrual is exactly the percentage of the goods of a delivered real shop order, rounded down; credits for returns
-- never go below nothing or above that accrual; a reversal names a payment or waiver of the same shop and amount.
CREATE FUNCTION shop_commission_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v RECORD; accrued integer; credited bigint; target RECORD;
BEGIN
  -- What staff record for one shop happens one after the other (the API's login may not lock rows of these tables).
  IF NEW."vendorOrderId" IS NULL THEN PERFORM 1 FROM "VendorBranch" WHERE "id" = NEW."branchId" FOR NO KEY UPDATE; END IF;
  IF NEW."vendorOrderId" IS NOT NULL THEN
    SELECT vo."branchId", vo."status", vo."itemTotalPiasters" - vo."shopDiscountPiasters" AS goods, vo."commissionBpsSnapshot" AS bps, o."isSandbox" INTO v
      FROM "VendorOrder" vo JOIN "Order" o ON o."id" = vo."orderId" WHERE vo."id" = NEW."vendorOrderId" FOR NO KEY UPDATE OF vo;
    IF v."isSandbox" OR v."branchId" <> NEW."branchId" THEN RAISE EXCEPTION 'Shop commission belongs to a real order of that shop' USING ERRCODE = '23514'; END IF;
    IF NEW."kind" = 'ACCRUAL' THEN
      IF v."status" <> 'DELIVERED' OR NEW."commissionBps" <> v.bps OR NEW."goodsPiasters" <> v.goods
         OR NEW."amountPiasters" <> v.goods::bigint * v.bps / 10000 THEN
        RAISE EXCEPTION 'Shop commission must be the order''s own percentage of its delivered goods' USING ERRCODE = '23514';
      END IF;
    ELSE
      SELECT "amountPiasters" INTO accrued FROM "ShopCommissionEntry" WHERE "vendorOrderId" = NEW."vendorOrderId" AND "kind" = 'ACCRUAL';
      SELECT coalesce(sum(CASE "kind" WHEN 'RETURN_CREDIT' THEN "amountPiasters" ELSE -"amountPiasters" END), 0) INTO credited
        FROM "ShopCommissionEntry" WHERE "vendorOrderId" = NEW."vendorOrderId" AND "kind" IN ('RETURN_CREDIT', 'RETURN_CREDIT_UNDONE');
      credited := credited + CASE NEW."kind" WHEN 'RETURN_CREDIT' THEN NEW."amountPiasters" ELSE -NEW."amountPiasters" END;
      IF accrued IS NULL OR credited < 0 OR credited > accrued THEN RAISE EXCEPTION 'Return credits stay between nothing and the commission of that order' USING ERRCODE = '23514'; END IF;
    END IF;
  END IF;
  IF NEW."kind" = 'REVERSAL' THEN
    SELECT e."branchId", e."kind", e."amountPiasters", a."answer" INTO target FROM "ShopCommissionEntry" e LEFT JOIN "ShopCommissionAnswer" a ON a."entryId" = e."id" WHERE e."id" = NEW."reversalOfId";
    IF target."kind" IS NULL OR target."kind" NOT IN ('PAYMENT', 'WAIVER') OR target."branchId" <> NEW."branchId" OR target."amountPiasters" <> NEW."amountPiasters" THEN
      RAISE EXCEPTION 'A reversal cancels one payment or waiver of the same shop, in full' USING ERRCODE = '23514';
    END IF;
    IF target."answer" IS NOT DISTINCT FROM 'DISPUTED' OR (target."kind" = 'WAIVER' AND target."answer" IS NULL) THEN RAISE EXCEPTION 'That row does not count' USING ERRCODE = '23514'; END IF;
    IF EXISTS (SELECT 1 FROM "ShopCommissionEntry" r LEFT JOIN "ShopCommissionAnswer" a ON a."entryId" = r."id" WHERE r."reversalOfId" = NEW."reversalOfId" AND a."answer" IS DISTINCT FROM 'DISPUTED') THEN
      RAISE EXCEPTION 'That row already has a reversal' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shop_commission_entry_guard BEFORE INSERT ON "ShopCommissionEntry" FOR EACH ROW EXECUTE FUNCTION shop_commission_entry_guard();

CREATE FUNCTION shop_commission_answer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e RECORD;
BEGIN
  SELECT "kind", "actorId", "branchId" INTO e FROM "ShopCommissionEntry" WHERE "id" = NEW."entryId";
  PERFORM 1 FROM "VendorBranch" WHERE "id" = e."branchId" FOR NO KEY UPDATE;
  IF e."kind" NOT IN ('PAYMENT', 'WAIVER', 'REVERSAL') THEN RAISE EXCEPTION 'Only a payment, a waiver or a reversal is answered' USING ERRCODE = '23514'; END IF;
  IF e."actorId" = NEW."actorId" THEN RAISE EXCEPTION 'A second staff member answers' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM "ShopCommissionEntry" r LEFT JOIN "ShopCommissionAnswer" a ON a."entryId" = r."id" WHERE r."reversalOfId" = NEW."entryId" AND a."answer" IS DISTINCT FROM 'DISPUTED') THEN
    RAISE EXCEPTION 'This row is being reversed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shop_commission_answer_guard BEFORE INSERT ON "ShopCommissionAnswer" FOR EACH ROW EXECUTE FUNCTION shop_commission_answer_guard();

-- The rows of one shop that count, with their sign (+ the shop owes more, - it owes less) and the moment they count from.
-- A payment counts as soon as it is recorded, until a second staff member says it never came; a waiver and a reversal
-- count only once that second person confirmed them.
CREATE FUNCTION tayarak_shop_commission_rows(branch text) RETURNS TABLE (id text, kind "ShopCommissionKind", signed bigint, at timestamptz) LANGUAGE sql STABLE AS $$
  SELECT e."id", e."kind",
    CASE WHEN e."kind" IN ('ACCRUAL', 'RETURN_CREDIT_UNDONE', 'REVERSAL') THEN e."amountPiasters" ELSE -e."amountPiasters" END::bigint,
    CASE WHEN e."kind" IN ('WAIVER', 'REVERSAL') THEN a."recordedAt" ELSE e."recordedAt" END
  FROM "ShopCommissionEntry" e LEFT JOIN "ShopCommissionAnswer" a ON a."entryId" = e."id"
  WHERE e."branchId" = branch
    AND (e."kind" IN ('ACCRUAL', 'RETURN_CREDIT', 'RETURN_CREDIT_UNDONE') OR a."answer" = 'CONFIRMED' OR (e."kind" = 'PAYMENT' AND a."answer" IS NULL))
$$;
