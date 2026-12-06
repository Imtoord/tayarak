-- Roadmap F6e: app crash reports on our own server, without personal data.
-- CreateTable
CREATE TABLE "ClientErrorReport" (
    "id" TEXT NOT NULL,
    "app" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientErrorReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientErrorReport_createdAt_idx" ON "ClientErrorReport"("createdAt");

-- CreateIndex
CREATE INDEX "ClientErrorReport_app_createdAt_idx" ON "ClientErrorReport"("app", "createdAt");

ALTER TABLE "ClientErrorReport" ADD CONSTRAINT "ClientErrorReport_values_valid" CHECK (
  "app" IN ('customer', 'rider') AND "platform" IN ('android', 'ios', 'web', 'other')
  AND char_length("message") <= 500 AND ("stack" IS NULL OR char_length("stack") <= 8000)
);
