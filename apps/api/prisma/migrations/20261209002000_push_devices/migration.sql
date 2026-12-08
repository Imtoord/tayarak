-- Push notifications (D9): devices and the push worker's mark on each notice. No existing row changes.
-- AlterTable
ALTER TABLE "ChatNotice" ADD COLUMN     "pushedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "DeviceToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "appVersion" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeviceToken_token_key" ON "DeviceToken"("token");

-- CreateIndex
CREATE INDEX "DeviceToken_userId_lastSeenAt_idx" ON "DeviceToken"("userId", "lastSeenAt");

-- AddForeignKey
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_platform_check" CHECK ("platform" IN ('ANDROID') AND length("token") BETWEEN 20 AND 4096);
-- The worker reads only notices it has not handled yet.
CREATE INDEX "ChatNotice_push_pending_idx" ON "ChatNotice"("createdAt") WHERE "pushedAt" IS NULL;
