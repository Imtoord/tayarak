-- Product pictures with staff review. They are kept in PostgreSQL, so a backup is complete and the
-- offline demo needs no file service. Forward only and additive.
BEGIN;
CREATE TYPE "ProductImageStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REMOVED');
CREATE TABLE "ProductImage" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "status" "ProductImageStatus" NOT NULL,
  "bytes" BYTEA,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMPTZ(3),
  "reviewNote" TEXT,
  CONSTRAINT "ProductImage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProductImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProductImage_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ProductImage_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- A picture in use has its content; a refused or removed one has none.
  CONSTRAINT "ProductImage_content" CHECK (("status" IN ('PENDING', 'APPROVED')) = ("bytes" IS NOT NULL)),
  CONSTRAINT "ProductImage_size" CHECK (("bytes" IS NULL OR octet_length("bytes") BETWEEN 100 AND 400000) AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "ProductImage_review" CHECK ("status" NOT IN ('APPROVED', 'REJECTED') OR ("reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL)),
  CONSTRAINT "ProductImage_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "ProductImage_one_approved" ON "ProductImage"("productId") WHERE "status" = 'APPROVED';
CREATE UNIQUE INDEX "ProductImage_one_pending" ON "ProductImage"("productId") WHERE "status" = 'PENDING';
CREATE INDEX "ProductImage_productId_uploadedAt_idx" ON "ProductImage"("productId", "uploadedAt");
CREATE INDEX "ProductImage_uploadedById_uploadedAt_idx" ON "ProductImage"("uploadedById", "uploadedAt");
COMMIT;
