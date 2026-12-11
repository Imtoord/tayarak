-- Home banners (docs/production/MEDIA.md): wide pictures at the top of the customer home, per region, made by its
-- staff. The picture follows the product picture rules (small copy, bucket in r2 mode). Forward only and additive.
BEGIN;
CREATE TABLE "HomeBanner" (
  "id" TEXT NOT NULL,
  "regionId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "branchId" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "startsAt" TIMESTAMPTZ(3),
  "endsAt" TIMESTAMPTZ(3),
  "status" "ProductImageStatus" NOT NULL DEFAULT 'APPROVED',
  "bytes" BYTEA,
  "smallBytes" BYTEA,
  "storedAt" TIMESTAMPTZ(3),
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "removedById" TEXT,
  "removedAt" TIMESTAMPTZ(3),
  "removeReason" TEXT,
  "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HomeBanner_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HomeBanner_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "HomeBanner_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "HomeBanner_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "HomeBanner_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Only two states: shown (APPROVED) and taken down (REMOVED, with who, when and why, and no content).
  CONSTRAINT "HomeBanner_state" CHECK (CASE "status"
    WHEN 'APPROVED' THEN ("bytes" IS NOT NULL OR "storedAt" IS NOT NULL) AND "removedAt" IS NULL
    WHEN 'REMOVED' THEN "bytes" IS NULL AND "smallBytes" IS NULL AND "removedById" IS NOT NULL AND "removedAt" IS NOT NULL AND "removeReason" IS NOT NULL
    ELSE FALSE END),
  CONSTRAINT "HomeBanner_title" CHECK (char_length(btrim("title")) BETWEEN 2 AND 60),
  CONSTRAINT "HomeBanner_window" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt"),
  CONSTRAINT "HomeBanner_order" CHECK ("sortOrder" BETWEEN 0 AND 99),
  CONSTRAINT "HomeBanner_size" CHECK (("bytes" IS NULL OR octet_length("bytes") BETWEEN 100 AND 400000) AND ("smallBytes" IS NULL OR octet_length("smallBytes") BETWEEN 100 AND 200000) AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600 AND "width" >= "height" * 3 / 2),
  CONSTRAINT "HomeBanner_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE INDEX "HomeBanner_regionId_status_sortOrder_idx" ON "HomeBanner"("regionId", "status", "sortOrder");
CREATE INDEX "HomeBanner_to_store_idx" ON "HomeBanner"("uploadedAt") WHERE "status" = 'APPROVED' AND "storedAt" IS NULL;
CREATE INDEX "HomeBanner_to_unstore_idx" ON "HomeBanner"("uploadedAt") WHERE "status" = 'REMOVED' AND "storedAt" IS NOT NULL;
COMMIT;
