-- Help requests with replies, and a narrow order view for support staff. Additive only.
BEGIN;
CREATE TYPE "SupportTopic" AS ENUM ('LATE', 'ITEMS', 'PAYMENT', 'DELIVERY', 'SHOP', 'ACCOUNT', 'OTHER');
CREATE TYPE "SupportStatus" AS ENUM ('OPEN', 'WAITING', 'RESOLVED');
CREATE TABLE "SupportTicket" (
  "id" TEXT NOT NULL,
  "regionId" TEXT NOT NULL,
  "openedById" TEXT NOT NULL,
  "orderId" TEXT,
  "topic" "SupportTopic" NOT NULL,
  "status" "SupportStatus" NOT NULL DEFAULT 'OPEN',
  "assignedToId" TEXT,
  "version" INTEGER NOT NULL DEFAULT 0,
  "openerReadAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastMessageAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportTicket_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SupportTicket_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SupportTicket_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "SupportTicket_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SupportTicket_version" CHECK ("version" >= 0)
);
CREATE INDEX "SupportTicket_regionId_status_lastMessageAt_id_idx" ON "SupportTicket"("regionId", "status", "lastMessageAt", "id");
CREATE INDEX "SupportTicket_openedById_lastMessageAt_id_idx" ON "SupportTicket"("openedById", "lastMessageAt", "id");
CREATE INDEX "SupportTicket_orderId_idx" ON "SupportTicket"("orderId");
CREATE TABLE "SupportMessage" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "fromStaff" BOOLEAN NOT NULL,
  "internal" BOOLEAN NOT NULL DEFAULT false,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupportMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupportMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SupportMessage_body" CHECK (char_length("body") BETWEEN 1 AND 2000),
  -- Only staff write notes that the person cannot see.
  CONSTRAINT "SupportMessage_internal" CHECK (NOT "internal" OR "fromStaff")
);
CREATE INDEX "SupportMessage_ticketId_createdAt_id_idx" ON "SupportMessage"("ticketId", "createdAt", "id");
CREATE INDEX "SupportMessage_authorId_createdAt_idx" ON "SupportMessage"("authorId", "createdAt");
-- Support finds an order by the short number that people read out: the end of its id.
CREATE INDEX "Order_short_code_idx" ON "Order"(upper(right("id", 6)));
COMMIT;
