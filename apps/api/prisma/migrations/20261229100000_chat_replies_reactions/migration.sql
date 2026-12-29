-- Answering one message, and a reaction to a message, in every conversation (docs/production/CHAT.md). Additive only.
-- A reply points at a message of the same conversation (the service checks it) and loses only the pointer when that
-- message is deleted by the retention job.
ALTER TABLE "ChatMessage" ADD COLUMN "replyToId" TEXT;
ALTER TABLE "AnythingChatMessage" ADD COLUMN "replyToId" TEXT;
ALTER TABLE "PharmacyChatMessage" ADD COLUMN "replyToId" TEXT;
CREATE INDEX "ChatMessage_replyToId_idx" ON "ChatMessage"("replyToId");
CREATE INDEX "AnythingChatMessage_replyToId_idx" ON "AnythingChatMessage"("replyToId");
CREATE INDEX "PharmacyChatMessage_replyToId_idx" ON "PharmacyChatMessage"("replyToId");
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AnythingChatMessage" ADD CONSTRAINT "AnythingChatMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "AnythingChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PharmacyChatMessage" ADD CONSTRAINT "PharmacyChatMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "PharmacyChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One reaction per person and message. Taking it back leaves the row with no emoji: the service may not delete here.
CREATE TABLE "ChatReaction" (
  "messageId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "emoji" TEXT,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ChatReaction_pkey" PRIMARY KEY ("messageId", "actorId"),
  CONSTRAINT "ChatReaction_emoji_check" CHECK ("emoji" IN ('👍', '❤️', '😂', '😮', '😢', '🙏')),
  CONSTRAINT "ChatReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "AnythingChatReaction" (
  "messageId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "emoji" TEXT,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "AnythingChatReaction_pkey" PRIMARY KEY ("messageId", "actorId"),
  CONSTRAINT "AnythingChatReaction_emoji_check" CHECK ("emoji" IN ('👍', '❤️', '😂', '😮', '😢', '🙏')),
  CONSTRAINT "AnythingChatReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AnythingChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "PharmacyChatReaction" (
  "messageId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "emoji" TEXT,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "PharmacyChatReaction_pkey" PRIMARY KEY ("messageId", "actorId"),
  CONSTRAINT "PharmacyChatReaction_emoji_check" CHECK ("emoji" IN ('👍', '❤️', '😂', '😮', '😢', '🙏')),
  CONSTRAINT "PharmacyChatReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "PharmacyChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
