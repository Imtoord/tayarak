-- Phase 6: requests to join as a shop or a Rider, from the public page. New table only.
-- CreateTable
CREATE TABLE "JoinRequest" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "detail" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "staffNote" TEXT,
    "decidedById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JoinRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JoinRequest_regionId_status_createdAt_idx" ON "JoinRequest"("regionId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "JoinRequest_phone_createdAt_idx" ON "JoinRequest"("phone", "createdAt");

-- AddForeignKey
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_values_check" CHECK ("kind" IN ('SHOP', 'RIDER') AND "status" IN ('NEW', 'CONTACTED', 'ACCEPTED', 'DECLINED') AND length("name") BETWEEN 1 AND 80 AND "phone" ~ '^\+[1-9][0-9]{7,14}$' AND ("detail" IS NULL OR length("detail") <= 120) AND ("note" IS NULL OR length("note") <= 500) AND ("staffNote" IS NULL OR length("staffNote") <= 500));
