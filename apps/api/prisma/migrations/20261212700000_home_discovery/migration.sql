-- Customer home (roadmap F10.1, docs/DISCOVERY_AND_ADDRESSES.md): product categories curated by region staff and the
-- «مميز» row of featured shops. Both are only ever taken down (removedAt), never deleted, so the audit trail stays.
-- Rollback: drop both tables; nothing else refers to them.

-- CreateTable
CREATE TABLE "ProductCategory" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "sections" TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMPTZ(3),
    "removedById" TEXT,
    "removeReason" TEXT,

    CONSTRAINT "ProductCategory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductCategory_values" CHECK (
      char_length("nameAr") BETWEEN 2 AND 30 AND char_length("nameEn") BETWEEN 2 AND 30
      AND cardinality("sections") BETWEEN 1 AND 20 AND array_position("sections", NULL) IS NULL
      AND "sortOrder" BETWEEN 0 AND 99 AND "version" >= 0
      AND (("removedAt" IS NULL) = ("removedById" IS NULL)) AND (("removedAt" IS NULL) = ("removeReason" IS NULL))
    )
);

-- CreateTable
CREATE TABLE "FeaturedShop" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "endsAt" TIMESTAMPTZ(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMPTZ(3),
    "removedById" TEXT,
    "removeReason" TEXT,

    CONSTRAINT "FeaturedShop_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FeaturedShop_values" CHECK (
      "sortOrder" BETWEEN 0 AND 99 AND ("endsAt" IS NULL OR "endsAt" > "createdAt")
      AND (("removedAt" IS NULL) = ("removedById" IS NULL)) AND (("removedAt" IS NULL) = ("removeReason" IS NULL))
    )
);

-- CreateIndex
CREATE INDEX "ProductCategory_regionId_removedAt_sortOrder_idx" ON "ProductCategory"("regionId", "removedAt", "sortOrder");

-- CreateIndex
CREATE INDEX "FeaturedShop_regionId_removedAt_sortOrder_idx" ON "FeaturedShop"("regionId", "removedAt", "sortOrder");

-- CreateIndex
CREATE INDEX "FeaturedShop_branchId_idx" ON "FeaturedShop"("branchId");

-- One category of a name per region, however it is typed (قهوه = قهوة); a taken-down one frees its name.
CREATE UNIQUE INDEX "ProductCategory_live_name" ON "ProductCategory"("regionId", tayarak_search_form("nameAr")) WHERE "removedAt" IS NULL;

-- A shop is featured at most once at a time; an ended row is taken down before the shop is featured again.
CREATE UNIQUE INDEX "FeaturedShop_live_branch" ON "FeaturedShop"("branchId") WHERE "removedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "ProductCategory" ADD CONSTRAINT "ProductCategory_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeaturedShop" ADD CONSTRAINT "FeaturedShop_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeaturedShop" ADD CONSTRAINT "FeaturedShop_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
