-- Roadmap F10.5: ratings and reviews of shops and riders, with reports, moderation events and appeals.
-- CreateEnum
CREATE TYPE "ReviewSubjectKind" AS ENUM ('SHOP', 'RIDER');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PUBLISHED', 'HIDDEN');

-- CreateEnum
CREATE TYPE "ReviewModerationAction" AS ENUM ('HIDE', 'RESTORE', 'APPEAL_DECIDED');

-- CreateEnum
CREATE TYPE "ReviewAppealStatus" AS ENUM ('OPEN', 'DECIDED');

-- CreateTable
CREATE TABLE "Review" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "kind" "ReviewSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PUBLISHED',
    "isSandbox" BOOLEAN NOT NULL DEFAULT false,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewReport" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewModerationEvent" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" "ReviewModerationAction" NOT NULL,
    "outcome" TEXT,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewModerationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewAppeal" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "appellantId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" "ReviewAppealStatus" NOT NULL DEFAULT 'OPEN',
    "outcome" TEXT,
    "decidedById" TEXT,
    "decisionReason" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Review_kind_subjectId_status_isSandbox_idx" ON "Review"("kind", "subjectId", "status", "isSandbox");

-- CreateIndex
CREATE INDEX "Review_regionId_status_idx" ON "Review"("regionId", "status");

-- CreateIndex
CREATE INDEX "Review_authorId_idx" ON "Review"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "Review_orderId_kind_subjectId_key" ON "Review"("orderId", "kind", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewReport_reviewId_reporterId_key" ON "ReviewReport"("reviewId", "reporterId");

-- CreateIndex
CREATE INDEX "ReviewModerationEvent_reviewId_createdAt_idx" ON "ReviewModerationEvent"("reviewId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewAppeal_reviewId_key" ON "ReviewAppeal"("reviewId");

-- CreateIndex
CREATE INDEX "ReviewAppeal_status_createdAt_idx" ON "ReviewAppeal"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewReport" ADD CONSTRAINT "ReviewReport_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewReport" ADD CONSTRAINT "ReviewReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewModerationEvent" ADD CONSTRAINT "ReviewModerationEvent_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewModerationEvent" ADD CONSTRAINT "ReviewModerationEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewAppeal" ADD CONSTRAINT "ReviewAppeal_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewAppeal" ADD CONSTRAINT "ReviewAppeal_appellantId_fkey" FOREIGN KEY ("appellantId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewAppeal" ADD CONSTRAINT "ReviewAppeal_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Review" ADD CONSTRAINT "Review_values_valid" CHECK (
  "rating" BETWEEN 1 AND 5 AND ("comment" IS NULL OR char_length("comment") <= 500) AND "version" >= 0
);
ALTER TABLE "ReviewReport" ADD CONSTRAINT "ReviewReport_values_valid" CHECK (
  "reasonCode" IN ('ABUSIVE', 'SPAM', 'FAKE', 'PRIVACY', 'OTHER') AND ("note" IS NULL OR char_length("note") <= 200)
);
ALTER TABLE "ReviewModerationEvent" ADD CONSTRAINT "ReviewModerationEvent_values_valid" CHECK (
  char_length("reason") BETWEEN 1 AND 300 AND ("outcome" IS NULL OR "outcome" IN ('HIDE', 'KEEP')) AND (("action" = 'APPEAL_DECIDED') = ("outcome" IS NOT NULL))
);
ALTER TABLE "ReviewAppeal" ADD CONSTRAINT "ReviewAppeal_values_valid" CHECK (
  char_length("note") BETWEEN 1 AND 300 AND ("outcome" IS NULL OR "outcome" IN ('HIDE', 'KEEP'))
  AND (("status" = 'DECIDED') = ("decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL AND "outcome" IS NOT NULL AND "decisionReason" IS NOT NULL))
);
