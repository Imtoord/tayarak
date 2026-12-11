-- Parcel photos (docs/production/PARCELS.md): the Rider photographs the parcel at pickup, at the handover and when it
-- comes back; the sender may add photos to a damage report. Private like "order anything" receipts: kept in
-- PostgreSQL only, never in the public bucket, and append-only for the app (deploy/db/grants.sql). Forward only and
-- additive.
BEGIN;
CREATE TABLE "ParcelPhoto" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "bytes" BYTEA NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ParcelPhoto_pkey" PRIMARY KEY ("id"),
  -- Only a parcel can have parcel photos: the key points at the parcel's own row, not at any order.
  CONSTRAINT "ParcelPhoto_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ParcelDetail"("orderId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "ParcelPhoto_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ParcelPhoto_stage" CHECK ("stage" IN ('PICKUP', 'HANDOVER', 'RETURN', 'CLAIM')),
  CONSTRAINT "ParcelPhoto_size" CHECK (octet_length("bytes") BETWEEN 100 AND 400000 AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "ParcelPhoto_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE INDEX "ParcelPhoto_orderId_uploadedAt_idx" ON "ParcelPhoto"("orderId", "uploadedAt");
COMMIT;
