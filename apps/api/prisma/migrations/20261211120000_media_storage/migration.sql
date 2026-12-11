-- Approved product pictures may move to object storage (Cloudflare R2, docs/production/MEDIA.md), and every
-- approved picture gets a small copy for lists. Forward only and additive: two columns, and the content rule
-- widened so an approved picture is either in the database or in the bucket.
BEGIN;
ALTER TABLE "ProductImage" ADD COLUMN "smallBytes" BYTEA, ADD COLUMN "storedAt" TIMESTAMPTZ(3);
-- DROP reviewed: replaces ProductImage_content with a wider rule in the same transaction; PENDING, REJECTED and
-- REMOVED keep the old meaning, APPROVED may also be in the bucket. No row or column is removed.
ALTER TABLE "ProductImage" DROP CONSTRAINT "ProductImage_content";
ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_content" CHECK (CASE "status"
  -- Waiting for review: only in the database, never in the public bucket.
  WHEN 'PENDING' THEN "bytes" IS NOT NULL AND "smallBytes" IS NULL AND "storedAt" IS NULL
  -- In use: here, in the bucket, or both while it moves.
  WHEN 'APPROVED' THEN "bytes" IS NOT NULL OR "storedAt" IS NOT NULL
  -- Refused or removed: no content here. "storedAt" stays until the bucket copy is deleted too.
  ELSE "bytes" IS NULL AND "smallBytes" IS NULL END);
ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_small_size" CHECK ("smallBytes" IS NULL OR octet_length("smallBytes") BETWEEN 100 AND 200000);
-- The media worker's two queues: approved pictures still to copy, and retired ones still in the bucket.
CREATE INDEX "ProductImage_to_store_idx" ON "ProductImage"("uploadedAt") WHERE "status" = 'APPROVED' AND "storedAt" IS NULL;
CREATE INDEX "ProductImage_to_unstore_idx" ON "ProductImage"("uploadedAt") WHERE "status" IN ('REJECTED', 'REMOVED') AND "storedAt" IS NOT NULL;
COMMIT;
