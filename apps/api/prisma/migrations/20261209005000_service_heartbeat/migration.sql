-- Phase 6: when each background job last finished a round, for the staff health page. New table only.
-- CreateTable
CREATE TABLE "ServiceHeartbeat" (
    "name" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "detail" JSONB,

    CONSTRAINT "ServiceHeartbeat_pkey" PRIMARY KEY ("name")
);

ALTER TABLE "ServiceHeartbeat" ADD CONSTRAINT "ServiceHeartbeat_name_check" CHECK ("name" IN ('dispatch-worker', 'retention'));
