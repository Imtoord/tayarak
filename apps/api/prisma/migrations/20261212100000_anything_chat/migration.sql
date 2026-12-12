-- Customer <-> Rider chat on order-anything requests (docs/production/CHAT.md). A request is an AnythingOrder, not an
-- Order, so its conversation has its own tables with the same rules as order chat (text only, bounded lengths).
-- Additive only: no existing table, column or row changes.

-- CreateTable
CREATE TABLE "AnythingChatMessage" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "anythingOrderId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" "UserRole" NOT NULL,
    "clientKey" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnythingChatMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnythingChatMessage_kind_check" CHECK ("kind" IN ('TEXT')),
    CONSTRAINT "AnythingChatMessage_body_check" CHECK (length("body") BETWEEN 1 AND 1000)
);

-- CreateTable
CREATE TABLE "AnythingChatRead" (
    "anythingOrderId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "lastSequence" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AnythingChatRead_pkey" PRIMARY KEY ("anythingOrderId","actorId")
);

-- CreateTable
CREATE TABLE "AnythingChatBlock" (
    "anythingOrderId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "blocked" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AnythingChatBlock_pkey" PRIMARY KEY ("anythingOrderId","actorId")
);

-- CreateTable
CREATE TABLE "AnythingChatHold" (
    "anythingOrderId" TEXT NOT NULL,
    "heldById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnythingChatHold_pkey" PRIMARY KEY ("anythingOrderId"),
    CONSTRAINT "AnythingChatHold_reason_check" CHECK (length("reason") BETWEEN 1 AND 500)
);

-- CreateTable
CREATE TABLE "AnythingChatReport" (
    "id" TEXT NOT NULL,
    "anythingOrderId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnythingChatReport_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnythingChatReport_status_check" CHECK ("status" IN ('OPEN', 'PAUSED', 'DISMISSED')),
    CONSTRAINT "AnythingChatReport_reason_check" CHECK (length("reason") BETWEEN 1 AND 500)
);

-- CreateIndex
CREATE UNIQUE INDEX "AnythingChatMessage_sequence_key" ON "AnythingChatMessage"("sequence");

-- CreateIndex
CREATE INDEX "AnythingChatMessage_anythingOrderId_sequence_idx" ON "AnythingChatMessage"("anythingOrderId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "AnythingChatMessage_senderId_clientKey_key" ON "AnythingChatMessage"("senderId", "clientKey");

-- CreateIndex
CREATE INDEX "AnythingChatReport_anythingOrderId_status_idx" ON "AnythingChatReport"("anythingOrderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AnythingChatReport_reporterId_messageId_key" ON "AnythingChatReport"("reporterId", "messageId");

-- AddForeignKey
ALTER TABLE "AnythingChatMessage" ADD CONSTRAINT "AnythingChatMessage_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingChatRead" ADD CONSTRAINT "AnythingChatRead_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingChatBlock" ADD CONSTRAINT "AnythingChatBlock_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingChatHold" ADD CONSTRAINT "AnythingChatHold_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnythingChatReport" ADD CONSTRAINT "AnythingChatReport_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
