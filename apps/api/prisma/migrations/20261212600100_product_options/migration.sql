-- Sizes and add-ons (F11.2c, owner decision of 12 December 2026, docs/production/VARIANTS.md).
-- A product may have one SIZE group (one required choice whose price replaces the product price) and ADDONS groups
-- (min..max extras, each adding its own price). A cart line is a product plus its chosen options; an order line keeps an
-- immutable snapshot of the chosen options with their names and prices.

-- CreateEnum
CREATE TYPE "ProductOptionKind" AS ENUM ('SIZE', 'ADDONS');

-- CreateTable
CREATE TABLE "ProductOptionGroup" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "kind" "ProductOptionKind" NOT NULL,
    "name" TEXT NOT NULL,
    "minChoices" INTEGER NOT NULL,
    "maxChoices" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductOptionGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductOption" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pricePiasters" INTEGER NOT NULL,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductOptionGroup_productId_position_idx" ON "ProductOptionGroup"("productId", "position");

-- CreateIndex
CREATE INDEX "ProductOption_groupId_position_idx" ON "ProductOption"("groupId", "position");

-- AddForeignKey
ALTER TABLE "ProductOptionGroup" ADD CONSTRAINT "ProductOptionGroup_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOption" ADD CONSTRAINT "ProductOption_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ProductOptionGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one size group per product; a size group is exactly one choice; add-on limits stay small and ordered.
CREATE UNIQUE INDEX "ProductOptionGroup_one_size" ON "ProductOptionGroup"("productId") WHERE "kind" = 'SIZE';
ALTER TABLE "ProductOptionGroup" ADD CONSTRAINT "ProductOptionGroup_valid" CHECK (
  char_length("name") BETWEEN 1 AND 60 AND "position" >= 0
  AND (("kind" = 'SIZE' AND "minChoices" = 1 AND "maxChoices" = 1)
    OR ("kind" = 'ADDONS' AND "minChoices" >= 0 AND "maxChoices" BETWEEN 1 AND 20 AND "minChoices" <= "maxChoices"))
);
ALTER TABLE "ProductOption" ADD CONSTRAINT "ProductOption_valid" CHECK (
  char_length("name") BETWEEN 1 AND 60 AND "position" >= 0 AND "pricePiasters" BETWEEN 0 AND 10000000
);

-- A cart line is (cart, product, chosen options). The key is the sorted option ids, so the same choices are one line.
-- DROP reviewed: only the CartItem primary key is replaced by a wider one (cart, product, optionKey) in the same
-- statement; every existing line keeps its row with optionKey ''. No row, column or table is removed.
-- AlterTable
ALTER TABLE "CartItem" DROP CONSTRAINT "CartItem_pkey",
ADD COLUMN     "optionIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "optionKey" TEXT NOT NULL DEFAULT '',
ADD CONSTRAINT "CartItem_pkey" PRIMARY KEY ("cartId", "productId", "optionKey");
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_option_key" CHECK ("optionKey" = array_to_string("optionIds", ',') AND cardinality("optionIds") <= 20);

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "optionsSnapshot" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_options_snapshot_array" CHECK (jsonb_typeof("optionsSnapshot") = 'array');

-- The chosen options are part of the immutable line snapshot, exactly like its name and prices.
CREATE OR REPLACE FUNCTION protect_order_item_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."vendorOrderId",NEW."productNameSnapshot",NEW."qty",NEW."unitPricePiasters",NEW."totalPiasters",NEW."weightGramsSnapshot",NEW."volumeCm3Snapshot",NEW."cargoClassSnapshot",NEW."optionsSnapshot")
     IS DISTINCT FROM ROW(OLD."vendorOrderId",OLD."productNameSnapshot",OLD."qty",OLD."unitPricePiasters",OLD."totalPiasters",OLD."weightGramsSnapshot",OLD."volumeCm3Snapshot",OLD."cargoClassSnapshot",OLD."optionsSnapshot")
     OR (NEW."productId" IS NOT NULL AND NEW."productId" IS DISTINCT FROM OLD."productId") THEN
    RAISE EXCEPTION 'Order item snapshots are immutable' USING ERRCODE='23514';
  END IF; RETURN NEW;
END;
$$;
