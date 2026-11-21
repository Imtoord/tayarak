CREATE TABLE "ChatMessage" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "sequence" SERIAL NOT NULL UNIQUE,
 "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "channel" TEXT NOT NULL,
 "senderId" TEXT NOT NULL,
 "senderRole" "UserRole" NOT NULL,
 "clientKey" TEXT NOT NULL,
 "body" TEXT NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ChatMessage_body_check" CHECK (length("body") BETWEEN 1 AND 1000)
);
CREATE UNIQUE INDEX "ChatMessage_senderId_clientKey_key" ON "ChatMessage"("senderId", "clientKey");
CREATE INDEX "ChatMessage_orderId_channel_sequence_idx" ON "ChatMessage"("orderId", "channel", "sequence");
CREATE TABLE "ChatRead" (
 "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "channel" TEXT NOT NULL,
 "actorId" TEXT NOT NULL,
 "lastSequence" INTEGER NOT NULL DEFAULT 0 CHECK ("lastSequence" >= 0),
 "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 PRIMARY KEY ("orderId", "channel", "actorId")
);
