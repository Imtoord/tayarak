-- Shop logos and covers (docs/production/MEDIA.md), with the same review, small copy and bucket rules as product
-- pictures. Forward only and additive.
BEGIN;
CREATE TYPE "ShopImageKind" AS ENUM ('LOGO', 'COVER');
CREATE TABLE "ShopImage" (
  "id" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "kind" "ShopImageKind" NOT NULL,
  "status" "ProductImageStatus" NOT NULL,
  "bytes" BYTEA,
  "smallBytes" BYTEA,
  "storedAt" TIMESTAMPTZ(3),
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMPTZ(3),
  "reviewNote" TEXT,
  CONSTRAINT "ShopImage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShopImage_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ShopImage_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShopImage_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShopImage_content" CHECK (CASE "status"
    WHEN 'PENDING' THEN "bytes" IS NOT NULL AND "smallBytes" IS NULL AND "storedAt" IS NULL
    WHEN 'APPROVED' THEN "bytes" IS NOT NULL OR "storedAt" IS NOT NULL
    ELSE "bytes" IS NULL AND "smallBytes" IS NULL END),
  CONSTRAINT "ShopImage_size" CHECK (("bytes" IS NULL OR octet_length("bytes") BETWEEN 100 AND 400000) AND ("smallBytes" IS NULL OR octet_length("smallBytes") BETWEEN 100 AND 200000) AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "ShopImage_review" CHECK ("status" NOT IN ('APPROVED', 'REJECTED') OR ("reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL)),
  CONSTRAINT "ShopImage_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "ShopImage_one_approved" ON "ShopImage"("vendorId", "kind") WHERE "status" = 'APPROVED';
CREATE UNIQUE INDEX "ShopImage_one_pending" ON "ShopImage"("vendorId", "kind") WHERE "status" = 'PENDING';
CREATE INDEX "ShopImage_vendorId_kind_uploadedAt_idx" ON "ShopImage"("vendorId", "kind", "uploadedAt");
CREATE INDEX "ShopImage_uploadedById_uploadedAt_idx" ON "ShopImage"("uploadedById", "uploadedAt");
CREATE INDEX "ShopImage_to_store_idx" ON "ShopImage"("uploadedAt") WHERE "status" = 'APPROVED' AND "storedAt" IS NULL;
CREATE INDEX "ShopImage_to_unstore_idx" ON "ShopImage"("uploadedAt") WHERE "status" IN ('REJECTED', 'REMOVED') AND "storedAt" IS NOT NULL;
COMMIT;
