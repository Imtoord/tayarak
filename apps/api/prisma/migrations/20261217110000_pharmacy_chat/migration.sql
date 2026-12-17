-- Customer <-> pharmacy conversation without an order (owner, 17 December 2026: «اعملها على مسؤوليتي»).
-- Questions only: no medicine order, price or checkout goes through it. See docs/production/PHARMACY_CHAT.md.
-- Messages and their private photos are deleted 30 days after they were sent (scripts/retention.mjs,
-- RETENTION_PHARMACY_CHAT_DAYS). The region switch PHARMACY_CHAT stays closed until staff open it at /rollout.

-- AlterEnum
ALTER TYPE "RegionService" ADD VALUE 'PHARMACY_CHAT';

-- CreateTable
CREATE TABLE "PharmacyConversation" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMPTZ(3),

    CONSTRAINT "PharmacyConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PharmacyChatMessage" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" "UserRole" NOT NULL,
    "clientKey" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PharmacyChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PharmacyChatPhoto" (
    "messageId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,

    CONSTRAINT "PharmacyChatPhoto_pkey" PRIMARY KEY ("messageId")
);

-- CreateTable
CREATE TABLE "PharmacyChatRead" (
    "conversationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "lastSequence" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PharmacyChatRead_pkey" PRIMARY KEY ("conversationId","actorId")
);

-- CreateTable
CREATE TABLE "PharmacyChatBlock" (
    "conversationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "blocked" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PharmacyChatBlock_pkey" PRIMARY KEY ("conversationId","actorId")
);

-- CreateTable
CREATE TABLE "PharmacyChatReport" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PharmacyChatReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PharmacyChatNotice" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PHARMACY_CHAT_MESSAGE',
    "messageId" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "pushedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PharmacyChatNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PharmacyConversation_branchId_lastMessageAt_idx" ON "PharmacyConversation"("branchId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "PharmacyConversation_customerId_branchId_key" ON "PharmacyConversation"("customerId", "branchId");

-- CreateIndex
CREATE UNIQUE INDEX "PharmacyChatMessage_sequence_key" ON "PharmacyChatMessage"("sequence");

-- CreateIndex
CREATE INDEX "PharmacyChatMessage_conversationId_sequence_idx" ON "PharmacyChatMessage"("conversationId", "sequence");

-- CreateIndex
CREATE INDEX "PharmacyChatMessage_createdAt_idx" ON "PharmacyChatMessage"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PharmacyChatMessage_senderId_clientKey_key" ON "PharmacyChatMessage"("senderId", "clientKey");

-- CreateIndex
CREATE INDEX "PharmacyChatReport_conversationId_status_idx" ON "PharmacyChatReport"("conversationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PharmacyChatReport_reporterId_messageId_key" ON "PharmacyChatReport"("reporterId", "messageId");

-- CreateIndex
CREATE INDEX "PharmacyChatNotice_pushedAt_createdAt_idx" ON "PharmacyChatNotice"("pushedAt", "createdAt");

-- CreateIndex
CREATE INDEX "PharmacyChatNotice_recipientId_createdAt_idx" ON "PharmacyChatNotice"("recipientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PharmacyChatNotice_recipientId_messageId_key" ON "PharmacyChatNotice"("recipientId", "messageId");

-- AddForeignKey
ALTER TABLE "PharmacyConversation" ADD CONSTRAINT "PharmacyConversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PharmacyConversation" ADD CONSTRAINT "PharmacyConversation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PharmacyChatMessage" ADD CONSTRAINT "PharmacyChatMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PharmacyConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PharmacyChatPhoto" ADD CONSTRAINT "PharmacyChatPhoto_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "PharmacyChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PharmacyChatRead" ADD CONSTRAINT "PharmacyChatRead_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PharmacyConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PharmacyChatBlock" ADD CONSTRAINT "PharmacyChatBlock_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PharmacyConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PharmacyChatReport" ADD CONSTRAINT "PharmacyChatReport_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PharmacyConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PharmacyChatNotice" ADD CONSTRAINT "PharmacyChatNotice_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PharmacyConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

