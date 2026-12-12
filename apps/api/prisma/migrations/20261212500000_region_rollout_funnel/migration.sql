-- Roadmap F13.8 (per-region rollout) and F13.13 (order funnel), docs/production/REGION_ROLLOUT.md and METRICS.md.
-- Rollback: drop the four tables and the two types; nothing else refers to them.

-- CreateEnum
CREATE TYPE "RegionService" AS ENUM ('SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'CHAT');

-- CreateEnum
CREATE TYPE "FunnelStep" AS ENUM ('SHOP_VIEWED', 'CART_ADDED', 'CHECKOUT_OPENED');

-- A staff switch can only close a service the server settings open. No row: the settings decide.
CREATE TABLE "RegionServiceSwitch" (
    "regionId" TEXT NOT NULL,
    "service" "RegionService" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegionServiceSwitch_pkey" PRIMARY KEY ("regionId","service"),
    CONSTRAINT "RegionServiceSwitch_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 500),
    CONSTRAINT "RegionServiceSwitch_version_check" CHECK ("version" >= 1)
);

-- Daily counts per region and step: no user, device or session column.
CREATE TABLE "FunnelDailyCount" (
    "regionId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "step" "FunnelStep" NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "FunnelDailyCount_pkey" PRIMARY KEY ("regionId","day","step"),
    CONSTRAINT "FunnelDailyCount_count_check" CHECK ("count" >= 0)
);

-- Salted hashes that stop a customer being counted twice for a step on one day; purged with their salt the next day.
CREATE TABLE "FunnelSeen" (
    "hash" TEXT NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "FunnelSeen_pkey" PRIMARY KEY ("hash")
);

CREATE TABLE "FunnelDaySalt" (
    "day" DATE NOT NULL,
    "salt" TEXT NOT NULL,

    CONSTRAINT "FunnelDaySalt_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE INDEX "FunnelSeen_day_idx" ON "FunnelSeen"("day");

-- AddForeignKey
ALTER TABLE "RegionServiceSwitch" ADD CONSTRAINT "RegionServiceSwitch_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FunnelDailyCount" ADD CONSTRAINT "FunnelDailyCount_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
