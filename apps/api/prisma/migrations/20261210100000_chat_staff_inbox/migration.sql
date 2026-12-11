-- Order chat: message kind (TEXT only; pictures and voice are on hold) and staff holds.
-- Additive only: no existing column or row changes.
ALTER TABLE "ChatMessage" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'TEXT';
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_kind_check" CHECK ("kind" IN ('TEXT'));

-- CreateTable
CREATE TABLE "ChatHold" (
    "orderId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "heldById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatHold_pkey" PRIMARY KEY ("orderId","channel"),
    CONSTRAINT "ChatHold_reason_check" CHECK (length("reason") BETWEEN 1 AND 500)
);

-- AddForeignKey
ALTER TABLE "ChatHold" ADD CONSTRAINT "ChatHold_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

