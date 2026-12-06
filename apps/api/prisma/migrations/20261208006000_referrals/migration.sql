-- F10.8 referrals and loyalty credits (docs/production/REFERRALS.md). Rewards stay off until owner decision D13.
-- CreateEnum
CREATE TYPE "ReferralCampaignStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "ReferralOutcome" AS ENUM ('PENDING', 'REWARDED', 'WOULD_QUALIFY', 'NOT_QUALIFIED', 'REVERSED');

-- CreateEnum
CREATE TYPE "ReferralEventKind" AS ENUM ('ATTACHED', 'REWARDED', 'WOULD_QUALIFY', 'NOT_QUALIFIED', 'REWARD_GRANTED', 'REWARD_REVOKED', 'USED_REWARD_REVERSED', 'REVERSED', 'CAMPAIGN_CREATED', 'CAMPAIGN_ACTIVATED', 'CAMPAIGN_PAUSED', 'CAMPAIGN_ENDED');

-- CreateEnum
CREATE TYPE "ReferralAlertKind" AS ENUM ('SHARED_ADDRESS', 'BURST');

-- CreateEnum
CREATE TYPE "ReferralRewardRole" AS ENUM ('REFERRER', 'REFEREE');

-- CreateEnum
CREATE TYPE "ReferralRewardStatus" AS ENUM ('GRANTED', 'REVOKED', 'REVERSED_USED');

-- AlterTable
ALTER TABLE "Promotion" ADD COLUMN     "ownerCustomerId" TEXT;

-- CreateTable
CREATE TABLE "ReferralCode" (
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),

    CONSTRAINT "ReferralCode_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "ReferralCampaign" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "status" "ReferralCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "referrerRewardPiasters" INTEGER NOT NULL,
    "refereeRewardPiasters" INTEGER NOT NULL,
    "minOrderGoodsPiasters" INTEGER NOT NULL,
    "rewardMinGoodsPiasters" INTEGER NOT NULL,
    "rewardValidDays" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "activatedById" TEXT,
    "activatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ReferralCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Referral" (
    "id" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "refereeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "attachedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "outcome" "ReferralOutcome" NOT NULL DEFAULT 'PENDING',
    "orderId" TEXT,
    "campaignId" TEXT,
    "qualifiedGoodsPiasters" INTEGER,
    "decisionNote" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "reversedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralReward" (
    "id" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "role" "ReferralRewardRole" NOT NULL,
    "promotionId" TEXT NOT NULL,
    "amountPiasters" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "ReferralRewardStatus" NOT NULL DEFAULT 'GRANTED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ReferralReward_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralEvent" (
    "id" TEXT NOT NULL,
    "kind" "ReferralEventKind" NOT NULL,
    "referralId" TEXT,
    "campaignId" TEXT,
    "rewardId" TEXT,
    "orderId" TEXT,
    "actorId" TEXT,
    "amountPiasters" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),

    CONSTRAINT "ReferralEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralAlert" (
    "id" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "referrerId" TEXT NOT NULL,
    "kind" "ReferralAlertKind" NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),

    CONSTRAINT "ReferralAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReferralCode_code_key" ON "ReferralCode"("code");

-- CreateIndex
CREATE INDEX "ReferralCampaign_regionId_status_idx" ON "ReferralCampaign"("regionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_refereeId_key" ON "Referral"("refereeId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_orderId_key" ON "Referral"("orderId");

-- CreateIndex
CREATE INDEX "Referral_referrerId_attachedAt_idx" ON "Referral"("referrerId", "attachedAt");

-- CreateIndex
CREATE INDEX "Referral_campaignId_outcome_idx" ON "Referral"("campaignId", "outcome");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralReward_promotionId_key" ON "ReferralReward"("promotionId");

-- CreateIndex
CREATE INDEX "ReferralReward_customerId_idx" ON "ReferralReward"("customerId");

-- CreateIndex
CREATE INDEX "ReferralReward_campaignId_idx" ON "ReferralReward"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralReward_referralId_role_key" ON "ReferralReward"("referralId", "role");

-- CreateIndex
CREATE INDEX "ReferralEvent_referralId_createdAt_idx" ON "ReferralEvent"("referralId", "createdAt");

-- CreateIndex
CREATE INDEX "ReferralEvent_campaignId_kind_idx" ON "ReferralEvent"("campaignId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralEvent_rewardId_kind_key" ON "ReferralEvent"("rewardId", "kind");

-- CreateIndex
CREATE INDEX "ReferralAlert_createdAt_idx" ON "ReferralAlert"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralAlert_referralId_kind_key" ON "ReferralAlert"("referralId", "kind");

-- CreateIndex
CREATE INDEX "Promotion_ownerCustomerId_idx" ON "Promotion"("ownerCustomerId");

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_ownerCustomerId_fkey" FOREIGN KEY ("ownerCustomerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralCode" ADD CONSTRAINT "ReferralCode_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralCampaign" ADD CONSTRAINT "ReferralCampaign_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralCampaign" ADD CONSTRAINT "ReferralCampaign_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralCampaign" ADD CONSTRAINT "ReferralCampaign_activatedById_fkey" FOREIGN KEY ("activatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_refereeId_fkey" FOREIGN KEY ("refereeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "ReferralCampaign"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "Referral"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "ReferralCampaign"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralEvent" ADD CONSTRAINT "ReferralEvent_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "Referral"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralEvent" ADD CONSTRAINT "ReferralEvent_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "ReferralCampaign"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralEvent" ADD CONSTRAINT "ReferralEvent_rewardId_fkey" FOREIGN KEY ("rewardId") REFERENCES "ReferralReward"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralEvent" ADD CONSTRAINT "ReferralEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralAlert" ADD CONSTRAINT "ReferralAlert_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "Referral"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ReferralAlert" ADD CONSTRAINT "ReferralAlert_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- A personal credit is a promotion only its owner may use, exactly once, funded by the platform, for the whole cart.
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_personal_valid" CHECK (
  "ownerCustomerId" IS NULL OR ("perCustomerLimit" = 1 AND "totalLimit" = 1 AND "funding" = 'PLATFORM' AND "branchId" IS NULL)
);
-- The same guard as before, and the owner of a credit never changes either.
CREATE OR REPLACE FUNCTION promotion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Promotions are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."status" <> 'DRAFT' AND (NEW."code", NEW."branchId", NEW."kind", NEW."amountPiasters", NEW."percentBps", NEW."maxDiscountPiasters", NEW."minGoodsPiasters",
      NEW."startsAt", NEW."endsAt", NEW."perCustomerLimit", NEW."totalLimit", NEW."funding", NEW."budgetPiasters", NEW."updatedById", NEW."merchantAnswer")
    IS DISTINCT FROM (OLD."code", OLD."branchId", OLD."kind", OLD."amountPiasters", OLD."percentBps", OLD."maxDiscountPiasters", OLD."minGoodsPiasters",
      OLD."startsAt", OLD."endsAt", OLD."perCustomerLimit", OLD."totalLimit", OLD."funding", OLD."budgetPiasters", OLD."updatedById", OLD."merchantAnswer") THEN
    RAISE EXCEPTION 'A promotion is edited only while it is a draft' USING ERRCODE = '55000';
  END IF;
  IF NEW."regionId" <> OLD."regionId" OR NEW."createdById" <> OLD."createdById" OR NEW."createdAt" <> OLD."createdAt"
     OR NEW."ownerCustomerId" IS DISTINCT FROM OLD."ownerCustomerId"
     OR (OLD."status" = 'ENDED' AND NEW."status" <> 'ENDED') OR (OLD."status" <> 'DRAFT' AND NEW."status" = 'DRAFT') THEN
    RAISE EXCEPTION 'Invalid promotion change' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

-- Codes: ten characters of an alphabet without look-alikes; made once, never changed or removed.
ALTER TABLE "ReferralCode" ADD CONSTRAINT "ReferralCode_code_valid" CHECK ("code" ~ '^[A-HJKMNP-Z2-9]{10}$');
CREATE FUNCTION referral_code_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Referral codes never change' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER referral_code_guard BEFORE UPDATE OR DELETE ON "ReferralCode" FOR EACH ROW EXECUTE FUNCTION referral_code_guard();

-- Campaign terms are fixed when written; a different staff member activates; one active campaign per region.
ALTER TABLE "ReferralCampaign" ADD CONSTRAINT "ReferralCampaign_valid" CHECK (
  "endsAt" > "startsAt" AND "version" >= 0
  AND "referrerRewardPiasters" > 0 AND "referrerRewardPiasters" <= 100000000
  AND "refereeRewardPiasters" > 0 AND "refereeRewardPiasters" <= 100000000
  AND "minOrderGoodsPiasters" >= 0 AND "minOrderGoodsPiasters" <= 100000000
  AND "rewardMinGoodsPiasters" >= 0 AND "rewardMinGoodsPiasters" <= 100000000
  AND "rewardValidDays" >= 1 AND "rewardValidDays" <= 366
  AND (("activatedById" IS NULL) = ("activatedAt" IS NULL))
  AND ("activatedById" IS NULL OR "activatedById" <> "createdById")
  AND ("status" = 'DRAFT' OR "activatedById" IS NOT NULL OR "status" = 'ENDED')
);
CREATE UNIQUE INDEX "ReferralCampaign_one_active_per_region" ON "ReferralCampaign"("regionId") WHERE "status" = 'ACTIVE';
CREATE FUNCTION referral_campaign_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Referral campaigns are kept' USING ERRCODE = '55000'; END IF;
  IF (NEW."regionId", NEW."startsAt", NEW."endsAt", NEW."referrerRewardPiasters", NEW."refereeRewardPiasters", NEW."minOrderGoodsPiasters", NEW."rewardMinGoodsPiasters", NEW."rewardValidDays", NEW."createdById", NEW."createdAt")
    IS DISTINCT FROM (OLD."regionId", OLD."startsAt", OLD."endsAt", OLD."referrerRewardPiasters", OLD."refereeRewardPiasters", OLD."minOrderGoodsPiasters", OLD."rewardMinGoodsPiasters", OLD."rewardValidDays", OLD."createdById", OLD."createdAt")
    OR (OLD."status" = 'ENDED' AND NEW."status" <> 'ENDED') OR (OLD."status" <> 'DRAFT' AND NEW."status" = 'DRAFT') THEN
    RAISE EXCEPTION 'Referral campaign terms never change, and ENDED is final' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_campaign_guard BEFORE UPDATE OR DELETE ON "ReferralCampaign" FOR EACH ROW EXECUTE FUNCTION referral_campaign_guard();

-- One referral per referee, never oneself; decided once, reversed at most once.
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_valid" CHECK (
  "referrerId" <> "refereeId"
  AND ("outcome" = 'PENDING') = ("decidedAt" IS NULL)
  AND ("outcome" <> 'PENDING' OR ("orderId" IS NULL AND "campaignId" IS NULL AND "qualifiedGoodsPiasters" IS NULL))
  AND ("outcome" NOT IN ('REWARDED', 'WOULD_QUALIFY', 'REVERSED') OR ("orderId" IS NOT NULL AND "campaignId" IS NOT NULL AND "qualifiedGoodsPiasters" IS NOT NULL))
  AND ("outcome" = 'REVERSED') = ("reversedAt" IS NOT NULL)
  AND ("qualifiedGoodsPiasters" IS NULL OR "qualifiedGoodsPiasters" >= 0)
  AND ("decisionNote" IS NULL OR char_length("decisionNote") <= 200)
);
CREATE FUNCTION referral_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Referrals are kept' USING ERRCODE = '55000'; END IF;
  IF (NEW."referrerId", NEW."refereeId", NEW."code", NEW."attachedAt") IS DISTINCT FROM (OLD."referrerId", OLD."refereeId", OLD."code", OLD."attachedAt")
    OR (OLD."flagged" AND NOT NEW."flagged")
    OR (OLD."outcome" <> 'PENDING' AND (NEW."orderId", NEW."campaignId", NEW."qualifiedGoodsPiasters", NEW."decidedAt") IS DISTINCT FROM (OLD."orderId", OLD."campaignId", OLD."qualifiedGoodsPiasters", OLD."decidedAt"))
    OR (OLD."outcome" <> NEW."outcome" AND NOT (
      (OLD."outcome" = 'PENDING' AND NEW."outcome" IN ('REWARDED', 'WOULD_QUALIFY', 'NOT_QUALIFIED'))
      OR (OLD."outcome" IN ('REWARDED', 'WOULD_QUALIFY') AND NEW."outcome" = 'REVERSED'))) THEN
    RAISE EXCEPTION 'Invalid referral change' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_guard BEFORE UPDATE OR DELETE ON "Referral" FOR EACH ROW EXECUTE FUNCTION referral_guard();

-- A credit: a positive amount; only its status moves, once, from GRANTED.
ALTER TABLE "ReferralReward" ADD CONSTRAINT "ReferralReward_valid" CHECK (
  "amountPiasters" > 0 AND "amountPiasters" <= 100000000 AND ("status" = 'GRANTED') = ("revokedAt" IS NULL)
);
CREATE FUNCTION referral_reward_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Referral rewards are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."status" <> 'GRANTED' OR (NEW."referralId", NEW."campaignId", NEW."customerId", NEW."role", NEW."promotionId", NEW."amountPiasters", NEW."expiresAt", NEW."createdAt")
    IS DISTINCT FROM (OLD."referralId", OLD."campaignId", OLD."customerId", OLD."role", OLD."promotionId", OLD."amountPiasters", OLD."expiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'A referral reward is revoked once and never edited' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_reward_guard BEFORE UPDATE OR DELETE ON "ReferralReward" FOR EACH ROW EXECUTE FUNCTION referral_reward_guard();

-- History and abuse alerts are append-only.
CREATE FUNCTION referral_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Referral history is append-only' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER referral_event_append_only BEFORE UPDATE OR DELETE ON "ReferralEvent" FOR EACH ROW EXECUTE FUNCTION referral_append_only();
CREATE TRIGGER referral_event_no_truncate BEFORE TRUNCATE ON "ReferralEvent" FOR EACH STATEMENT EXECUTE FUNCTION referral_append_only();
CREATE TRIGGER referral_alert_append_only BEFORE UPDATE OR DELETE ON "ReferralAlert" FOR EACH ROW EXECUTE FUNCTION referral_append_only();
CREATE TRIGGER referral_alert_no_truncate BEFORE TRUNCATE ON "ReferralAlert" FOR EACH STATEMENT EXECUTE FUNCTION referral_append_only();
ALTER TABLE "ReferralEvent" ADD CONSTRAINT "ReferralEvent_valid" CHECK (
  ("note" IS NULL OR char_length("note") <= 500) AND ("amountPiasters" IS NULL OR "amountPiasters" >= 0)
  AND ("referralId" IS NOT NULL OR "campaignId" IS NOT NULL)
);
-- A referral is decided once and reversed once, so each of these events exists at most once per referral.
CREATE UNIQUE INDEX "ReferralEvent_decision_once" ON "ReferralEvent"("referralId", "kind") WHERE "kind" IN ('ATTACHED', 'REWARDED', 'WOULD_QUALIFY', 'NOT_QUALIFIED', 'REVERSED');
ALTER TABLE "ReferralAlert" ADD CONSTRAINT "ReferralAlert_valid" CHECK ("detail" IS NULL OR char_length("detail") <= 200);
