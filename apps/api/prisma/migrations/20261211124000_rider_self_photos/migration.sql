-- A Rider may take their own photo in the app (docs/production/MEDIA.md). It waits for staff of the Rider's region,
-- who approve or refuse it; the photo in use stays until then. Forward only and additive: three columns, the state
-- rule widened to the two review states, and one waiting photo a Rider at most.
BEGIN;
ALTER TABLE "RiderPhoto" ADD COLUMN "reviewedById" TEXT, ADD COLUMN "reviewedAt" TIMESTAMPTZ(3), ADD COLUMN "reviewNote" TEXT;
ALTER TABLE "RiderPhoto" ADD CONSTRAINT "RiderPhoto_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- DROP reviewed: replaces RiderPhoto_state with a wider rule in the same transaction; APPROVED and REMOVED keep the
-- old meaning, PENDING and REJECTED are new. No row or column is removed.
ALTER TABLE "RiderPhoto" DROP CONSTRAINT "RiderPhoto_state";
ALTER TABLE "RiderPhoto" ADD CONSTRAINT "RiderPhoto_state" CHECK (CASE "status"
  -- Taken by the Rider, waiting for staff: has its content, not reviewed yet.
  WHEN 'PENDING' THEN "bytes" IS NOT NULL AND "removedAt" IS NULL AND "reviewedAt" IS NULL
  -- In use: has its content.
  WHEN 'APPROVED' THEN "bytes" IS NOT NULL AND "removedAt" IS NULL
  -- Refused: no content, and who, when and why.
  WHEN 'REJECTED' THEN "bytes" IS NULL AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "reviewNote" IS NOT NULL
  -- Removed or replaced: no content, and who, when and why.
  WHEN 'REMOVED' THEN "bytes" IS NULL AND "removedById" IS NOT NULL AND "removedAt" IS NOT NULL AND "removeReason" IS NOT NULL
  ELSE FALSE END);
CREATE UNIQUE INDEX "RiderPhoto_one_waiting" ON "RiderPhoto"("riderId") WHERE "status" = 'PENDING';
-- Staff's queue of photos to review, oldest first.
CREATE INDEX "RiderPhoto_to_review_idx" ON "RiderPhoto"("takenAt") WHERE "status" = 'PENDING';
COMMIT;
