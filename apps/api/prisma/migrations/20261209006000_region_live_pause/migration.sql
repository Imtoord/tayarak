-- Phase 6: staff can pause new real orders in a region from the portal (open orders continue). Nullable columns only.
-- AlterTable
ALTER TABLE "Region" ADD COLUMN     "livePausedAt" TIMESTAMPTZ(3),
ADD COLUMN     "livePausedReason" TEXT;

ALTER TABLE "Region" ADD CONSTRAINT "Region_live_pause_check" CHECK (("livePausedAt" IS NULL) = ("livePausedReason" IS NULL) AND ("livePausedReason" IS NULL OR length("livePausedReason") BETWEEN 1 AND 500));
