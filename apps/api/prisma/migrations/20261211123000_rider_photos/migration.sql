-- Rider photos (docs/production/MEDIA.md): taken by staff at onboarding, shown to the customer whose order the
-- Rider is carrying. Private: kept in PostgreSQL, never in the public bucket. Forward only and additive.
BEGIN;
CREATE TABLE "RiderPhoto" (
  "id" TEXT NOT NULL,
  "riderId" TEXT NOT NULL,
  "status" "ProductImageStatus" NOT NULL DEFAULT 'APPROVED',
  "bytes" BYTEA,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "takenById" TEXT NOT NULL,
  "takenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "removedById" TEXT,
  "removedAt" TIMESTAMPTZ(3),
  "removeReason" TEXT,
  CONSTRAINT "RiderPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RiderPhoto_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "RiderPhoto_takenById_fkey" FOREIGN KEY ("takenById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RiderPhoto_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- In use: has its content. Removed: no content, and who, when and why.
  CONSTRAINT "RiderPhoto_state" CHECK (CASE "status"
    WHEN 'APPROVED' THEN "bytes" IS NOT NULL AND "removedAt" IS NULL
    WHEN 'REMOVED' THEN "bytes" IS NULL AND "removedById" IS NOT NULL AND "removedAt" IS NOT NULL AND "removeReason" IS NOT NULL
    ELSE FALSE END),
  CONSTRAINT "RiderPhoto_size" CHECK (("bytes" IS NULL OR octet_length("bytes") BETWEEN 100 AND 400000) AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "RiderPhoto_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "RiderPhoto_one_in_use" ON "RiderPhoto"("riderId") WHERE "status" = 'APPROVED';
CREATE INDEX "RiderPhoto_riderId_status_idx" ON "RiderPhoto"("riderId", "status");
COMMIT;
