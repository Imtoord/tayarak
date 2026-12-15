-- The staff inbox (docs/production/STAFF_INBOX.md): one row for each waiting item that staff browsers were already told
-- about, so an alert goes out once. Only the kind and the item's id; old rows are removed after 30 days.
CREATE TABLE "StaffAlert" (
    "kind" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffAlert_pkey" PRIMARY KEY ("kind", "entityId")
);
CREATE INDEX "StaffAlert_createdAt_idx" ON "StaffAlert"("createdAt");
