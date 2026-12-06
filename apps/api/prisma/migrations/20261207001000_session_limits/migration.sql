-- Roadmap F5d: staff idle timeout and a global purge of expired sessions (SEC-14).
-- AlterTable
ALTER TABLE "AuthSession" ADD COLUMN "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");
