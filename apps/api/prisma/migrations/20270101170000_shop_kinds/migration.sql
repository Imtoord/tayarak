-- «أنواع المحلات» (docs/production/SHOP_KINDS.md): kinds of shop the staff add themselves, next to the five fixed ones in
-- "VendorCategory". A shop of such a kind keeps the category OTHER, so every rule about shops and every app that is
-- already installed goes on working. A kind is only ever taken down (removedAt), never deleted.
-- Rollback: docs/production/SHOP_KINDS.md. It only adds: one table and one empty column.

-- CreateTable
CREATE TABLE "ShopKind" (
    "id" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMPTZ(3),
    "removedById" TEXT,
    "removeReason" TEXT,

    CONSTRAINT "ShopKind_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShopKind_values" CHECK (
      char_length("nameAr") BETWEEN 2 AND 30 AND char_length("nameEn") BETWEEN 2 AND 30
      AND char_length("emoji") BETWEEN 1 AND 16 AND "sortOrder" BETWEEN 0 AND 99 AND "version" >= 0
      AND (("removedAt" IS NULL) = ("removedById" IS NULL)) AND (("removedAt" IS NULL) = ("removeReason" IS NULL))
    )
);

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN "kindId" TEXT;

-- Only a shop outside the fixed kinds has one of these, so a pharmacy or a restaurant never changes what it is.
ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_kind_of_other" CHECK ("kindId" IS NULL OR "category" = 'OTHER');

-- CreateIndex
CREATE INDEX "ShopKind_removedAt_sortOrder_idx" ON "ShopKind"("removedAt", "sortOrder");

-- CreateIndex
CREATE INDEX "Vendor_kindId_idx" ON "Vendor"("kindId");

-- One kind of a name, however it is typed (فاكهه = فاكهة); a taken-down one frees its name.
CREATE UNIQUE INDEX "ShopKind_live_name" ON "ShopKind"(tayarak_search_form("nameAr")) WHERE "removedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_kindId_fkey" FOREIGN KEY ("kindId") REFERENCES "ShopKind"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
