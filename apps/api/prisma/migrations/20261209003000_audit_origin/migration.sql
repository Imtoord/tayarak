-- SEC-08 / P2-10: where an audited action came from (network prefix and user agent). New nullable columns only.
-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "ipPrefix" TEXT,
ADD COLUMN     "userAgent" TEXT;

ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_origin_check" CHECK (("ipPrefix" IS NULL OR length("ipPrefix") <= 50) AND ("userAgent" IS NULL OR length("userAgent") <= 200));
