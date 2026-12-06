-- Roadmap F5d: rotating refresh tokens for the phone apps (SEC-14, P1-10).
-- AlterTable
ALTER TABLE "AuthSession" ADD COLUMN "previousRefreshHash" TEXT,
ADD COLUMN "refreshExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN "refreshHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_refreshHash_key" ON "AuthSession"("refreshHash");

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_previousRefreshHash_key" ON "AuthSession"("previousRefreshHash");

-- A refresh token always has an end, only hashes are stored, and a session that never had one cannot name an old one.
ALTER TABLE "AuthSession"
  ADD CONSTRAINT "AuthSession_refresh_valid" CHECK (
    ("refreshHash" IS NULL) = ("refreshExpiresAt" IS NULL)
    AND ("refreshHash" IS NULL OR "refreshHash" ~ '^[0-9a-f]{64}$')
    AND ("previousRefreshHash" IS NULL OR ("refreshHash" IS NOT NULL AND "previousRefreshHash" ~ '^[0-9a-f]{64}$'))
  );
