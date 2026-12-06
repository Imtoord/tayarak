-- F10.6 coupons and promotions. Real orders may not use one until owner decision D12 (docs/production/PROMOTIONS.md).
-- CreateEnum
CREATE TYPE "PromotionKind" AS ENUM ('FIXED_GOODS', 'PERCENT_GOODS', 'DELIVERY_FEE');

-- CreateEnum
CREATE TYPE "PromotionFunding" AS ENUM ('PLATFORM', 'MERCHANT');

-- CreateEnum
CREATE TYPE "PromotionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "PromotionMerchantAnswer" AS ENUM ('ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "PromotionEventKind" AS ENUM ('CREATED', 'EDITED', 'MERCHANT_ACCEPTED', 'MERCHANT_DECLINED', 'ACTIVATED', 'PAUSED', 'ENDED', 'REDEEMED', 'RELEASED');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "deliveryDiscountPiasters" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "goodsDiscountPiasters" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "promotionCode" TEXT,
ADD COLUMN     "promotionFunding" "PromotionFunding",
ADD COLUMN     "promotionKind" "PromotionKind";

-- CreateTable
CREATE TABLE "Promotion" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "branchId" TEXT,
    "kind" "PromotionKind" NOT NULL,
    "amountPiasters" INTEGER,
    "percentBps" INTEGER,
    "maxDiscountPiasters" INTEGER,
    "minGoodsPiasters" INTEGER NOT NULL DEFAULT 0,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "perCustomerLimit" INTEGER NOT NULL,
    "totalLimit" INTEGER NOT NULL,
    "funding" "PromotionFunding" NOT NULL,
    "budgetPiasters" INTEGER,
    "status" "PromotionStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "redeemedCount" INTEGER NOT NULL DEFAULT 0,
    "spentPiasters" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "merchantAnswer" "PromotionMerchantAnswer",
    "merchantAnsweredById" TEXT,
    "merchantAnsweredAt" TIMESTAMPTZ(3),
    "activatedById" TEXT,
    "activatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionCustomerUsage" (
    "promotionId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PromotionCustomerUsage_pkey" PRIMARY KEY ("promotionId","customerId")
);

-- CreateTable
CREATE TABLE "PromotionRedemption" (
    "id" TEXT NOT NULL,
    "promotionId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "PromotionKind" NOT NULL,
    "funding" "PromotionFunding" NOT NULL,
    "goodsDiscountPiasters" INTEGER NOT NULL,
    "deliveryDiscountPiasters" INTEGER NOT NULL,
    "isSandbox" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "releasedAt" TIMESTAMPTZ(3),
    "releaseReason" TEXT,

    CONSTRAINT "PromotionRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionEvent" (
    "id" TEXT NOT NULL,
    "promotionId" TEXT NOT NULL,
    "kind" "PromotionEventKind" NOT NULL,
    "actorId" TEXT,
    "redemptionId" TEXT,
    "promotionVersion" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),

    CONSTRAINT "PromotionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Promotion_branchId_idx" ON "Promotion"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "Promotion_regionId_code_key" ON "Promotion"("regionId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionRedemption_orderId_key" ON "PromotionRedemption"("orderId");

-- CreateIndex
CREATE INDEX "PromotionRedemption_promotionId_releasedAt_idx" ON "PromotionRedemption"("promotionId", "releasedAt");

-- CreateIndex
CREATE INDEX "PromotionEvent_promotionId_createdAt_idx" ON "PromotionEvent"("promotionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionEvent_redemptionId_kind_key" ON "PromotionEvent"("redemptionId", "kind");

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_merchantAnsweredById_fkey" FOREIGN KEY ("merchantAnsweredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_activatedById_fkey" FOREIGN KEY ("activatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionCustomerUsage" ADD CONSTRAINT "PromotionCustomerUsage_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionCustomerUsage" ADD CONSTRAINT "PromotionCustomerUsage_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionEvent" ADD CONSTRAINT "PromotionEvent_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionEvent" ADD CONSTRAINT "PromotionEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PromotionEvent" ADD CONSTRAINT "PromotionEvent_redemptionId_fkey" FOREIGN KEY ("redemptionId") REFERENCES "PromotionRedemption"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Every bound of a promotion, in the database as well as in the API.
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_definition_valid" CHECK (
  "code" ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'
  AND "minGoodsPiasters" >= 0 AND "minGoodsPiasters" <= 100000000
  AND "endsAt" > "startsAt"
  AND "perCustomerLimit" > 0 AND "totalLimit" > 0 AND "perCustomerLimit" <= "totalLimit" AND "totalLimit" <= 10000000
  AND ("budgetPiasters" IS NULL OR ("budgetPiasters" > 0 AND "budgetPiasters" <= 2000000000))
  AND ("amountPiasters" IS NULL OR ("amountPiasters" > 0 AND "amountPiasters" <= 100000000))
  AND ("percentBps" IS NULL OR ("percentBps" > 0 AND "percentBps" <= 10000))
  AND ("maxDiscountPiasters" IS NULL OR ("maxDiscountPiasters" > 0 AND "maxDiscountPiasters" <= 100000000))
  AND CASE "kind"
    WHEN 'FIXED_GOODS' THEN "amountPiasters" IS NOT NULL AND "percentBps" IS NULL AND "maxDiscountPiasters" IS NULL
    WHEN 'PERCENT_GOODS' THEN "percentBps" IS NOT NULL AND "maxDiscountPiasters" IS NOT NULL AND "amountPiasters" IS NULL
    ELSE ("amountPiasters" IS NOT NULL AND "percentBps" IS NULL AND "maxDiscountPiasters" IS NULL)
      OR ("percentBps" IS NOT NULL AND "amountPiasters" IS NULL)
  END
  AND ("funding" = 'PLATFORM' OR "branchId" IS NOT NULL)
);
-- Counters never pass their limits; the shop's answer and the activation are whole, and by someone else.
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_state_valid" CHECK (
  "version" >= 0 AND "redeemedCount" >= 0 AND "redeemedCount" <= "totalLimit"
  AND "spentPiasters" >= 0 AND ("budgetPiasters" IS NULL OR "spentPiasters" <= "budgetPiasters")
  AND (("merchantAnswer" IS NULL) = ("merchantAnsweredById" IS NULL) AND ("merchantAnsweredById" IS NULL) = ("merchantAnsweredAt" IS NULL))
  AND ("merchantAnswer" IS NULL OR "funding" = 'MERCHANT')
  AND ("merchantAnsweredById" IS NULL OR "merchantAnsweredById" <> "createdById")
  AND (("activatedById" IS NULL) = ("activatedAt" IS NULL))
  AND ("activatedById" IS NULL OR ("activatedById" <> "createdById" AND "activatedById" <> "updatedById"))
  AND ("status" <> 'ACTIVE' OR "activatedById" IS NOT NULL)
  AND ("status" <> 'ACTIVE' OR "funding" = 'PLATFORM' OR "merchantAnswer" = 'ACCEPTED')
);

-- The definition changes only while DRAFT; ENDED is final; nothing goes back to DRAFT; rows are never deleted.
CREATE FUNCTION promotion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Promotions are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."status" <> 'DRAFT' AND (NEW."code", NEW."branchId", NEW."kind", NEW."amountPiasters", NEW."percentBps", NEW."maxDiscountPiasters", NEW."minGoodsPiasters",
      NEW."startsAt", NEW."endsAt", NEW."perCustomerLimit", NEW."totalLimit", NEW."funding", NEW."budgetPiasters", NEW."updatedById", NEW."merchantAnswer")
    IS DISTINCT FROM (OLD."code", OLD."branchId", OLD."kind", OLD."amountPiasters", OLD."percentBps", OLD."maxDiscountPiasters", OLD."minGoodsPiasters",
      OLD."startsAt", OLD."endsAt", OLD."perCustomerLimit", OLD."totalLimit", OLD."funding", OLD."budgetPiasters", OLD."updatedById", OLD."merchantAnswer") THEN
    RAISE EXCEPTION 'A promotion is edited only while it is a draft' USING ERRCODE = '55000';
  END IF;
  IF NEW."regionId" <> OLD."regionId" OR NEW."createdById" <> OLD."createdById" OR NEW."createdAt" <> OLD."createdAt"
     OR (OLD."status" = 'ENDED' AND NEW."status" <> 'ENDED') OR (OLD."status" <> 'DRAFT' AND NEW."status" = 'DRAFT') THEN
    RAISE EXCEPTION 'Invalid promotion change' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER promotion_guard BEFORE UPDATE OR DELETE ON "Promotion" FOR EACH ROW EXECUTE FUNCTION promotion_guard();

ALTER TABLE "PromotionCustomerUsage" ADD CONSTRAINT "PromotionCustomerUsage_count_valid" CHECK ("count" >= 0);

-- A redemption is released at most once, and nothing else about it ever changes.
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_values_valid" CHECK (
  "goodsDiscountPiasters" >= 0 AND "deliveryDiscountPiasters" >= 0
  AND ("kind" = 'DELIVERY_FEE' OR "deliveryDiscountPiasters" = 0) AND ("kind" <> 'DELIVERY_FEE' OR "goodsDiscountPiasters" = 0)
  AND (("releasedAt" IS NULL) = ("releaseReason" IS NULL)) AND ("releaseReason" IS NULL OR btrim("releaseReason") <> '')
);
CREATE FUNCTION promotion_redemption_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Redemptions are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."releasedAt" IS NOT NULL OR (NEW."promotionId", NEW."orderId", NEW."customerId", NEW."code", NEW."kind", NEW."funding", NEW."goodsDiscountPiasters", NEW."deliveryDiscountPiasters", NEW."isSandbox", NEW."createdAt")
    IS DISTINCT FROM (OLD."promotionId", OLD."orderId", OLD."customerId", OLD."code", OLD."kind", OLD."funding", OLD."goodsDiscountPiasters", OLD."deliveryDiscountPiasters", OLD."isSandbox", OLD."createdAt") THEN
    RAISE EXCEPTION 'A redemption is released once and never edited' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER promotion_redemption_guard BEFORE UPDATE OR DELETE ON "PromotionRedemption" FOR EACH ROW EXECUTE FUNCTION promotion_redemption_guard();

CREATE FUNCTION promotion_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Promotion events are append-only' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER promotion_event_append_only BEFORE UPDATE OR DELETE ON "PromotionEvent" FOR EACH ROW EXECUTE FUNCTION promotion_event_append_only();
CREATE TRIGGER promotion_event_no_truncate BEFORE TRUNCATE ON "PromotionEvent" FOR EACH STATEMENT EXECUTE FUNCTION promotion_event_append_only();
ALTER TABLE "PromotionEvent" ADD CONSTRAINT "PromotionEvent_values_valid" CHECK (
  "promotionVersion" >= 0 AND ("note" IS NULL OR char_length("note") <= 500)
  AND (("kind" IN ('REDEEMED', 'RELEASED')) = ("redemptionId" IS NOT NULL))
);

-- An order's discount is its own amount: never negative, never more than the goods or the fee it reduces, and only
-- with the promotion it came from.
ALTER TABLE "Order" ADD CONSTRAINT "Order_promotion_valid" CHECK (
  "goodsDiscountPiasters" >= 0 AND "deliveryDiscountPiasters" >= 0
  AND "goodsDiscountPiasters" <= "productsTotalPiasters" AND "deliveryDiscountPiasters" <= "deliveryFeePiasters"
  AND (("promotionCode" IS NULL) = ("promotionKind" IS NULL) AND ("promotionKind" IS NULL) = ("promotionFunding" IS NULL))
  AND ("promotionCode" IS NOT NULL OR ("goodsDiscountPiasters" = 0 AND "deliveryDiscountPiasters" = 0))
);
