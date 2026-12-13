-- A conversation that does not need an order (owner decision, 13 December 2026).
--
-- Every chat today hangs off an order: ChatMessage."orderId" is required and the parties are derived from the order.
-- That leaves nowhere for a customer to ask a shop a question before buying, and nowhere for a pharmacy to answer a
-- prescription before an order exists. These tables add the standing thread. They are additive: no existing table,
-- column or row changes, so every order channel behaves exactly as it did.
--
-- A prescription is a request, never an order. Nothing is payable and nothing dispatches until a pharmacist has read
-- it, priced it in PrescriptionOffer, and the customer accepted. The photo stays with the pharmacy and support, and is
-- never shown to a rider.
--
-- Rollback (before any row exists): drop the four tables and the three enum types. Nothing else is touched.

CREATE TYPE "ConversationKind" AS ENUM ('SHOP', 'PHARMACY_REQUEST');
CREATE TYPE "ConversationStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "PrescriptionRequestStatus" AS ENUM ('SUBMITTED', 'OFFERED', 'ACCEPTED', 'DECLINED', 'CANCELLED');

CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "kind" "ConversationKind" NOT NULL DEFAULT 'SHOP',
    "status" "ConversationStatus" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ConversationMessage" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" "UserRole" NOT NULL,
    "clientKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "body" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConversationMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PrescriptionRequest" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "status" "PrescriptionRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "photoKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "orderId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "PrescriptionRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PrescriptionOffer" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "pharmacistId" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "totalPiasters" INTEGER NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PrescriptionOffer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Conversation_customerId_vendorId_kind_key" ON "Conversation"("customerId", "vendorId", "kind");
CREATE INDEX "Conversation_vendorId_status_updatedAt_idx" ON "Conversation"("vendorId", "status", "updatedAt");
CREATE INDEX "Conversation_customerId_updatedAt_idx" ON "Conversation"("customerId", "updatedAt");
CREATE UNIQUE INDEX "ConversationMessage_sequence_key" ON "ConversationMessage"("sequence");
CREATE UNIQUE INDEX "ConversationMessage_senderId_clientKey_key" ON "ConversationMessage"("senderId", "clientKey");
CREATE INDEX "ConversationMessage_conversationId_sequence_idx" ON "ConversationMessage"("conversationId", "sequence");
CREATE INDEX "PrescriptionRequest_vendorId_status_createdAt_idx" ON "PrescriptionRequest"("vendorId", "status", "createdAt");
CREATE INDEX "PrescriptionRequest_customerId_createdAt_idx" ON "PrescriptionRequest"("customerId", "createdAt");
CREATE INDEX "PrescriptionOffer_requestId_createdAt_idx" ON "PrescriptionOffer"("requestId", "createdAt");

ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ConversationMessage" ADD CONSTRAINT "ConversationMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrescriptionRequest" ADD CONSTRAINT "PrescriptionRequest_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PrescriptionOffer" ADD CONSTRAINT "PrescriptionOffer_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PrescriptionRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
