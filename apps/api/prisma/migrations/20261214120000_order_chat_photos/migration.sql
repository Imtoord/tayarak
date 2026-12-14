-- Pictures in order conversations, the Rider's photo of a shop order at the customer's door, and the customer's photos
-- of goods they send back (docs/production/MEDIA.md). Private, like parcel photos: kept in PostgreSQL, never in the
-- public bucket. Forward only and additive; the previous API version runs on this schema.
BEGIN;

-- A picture message keeps the body «صورة», so an older app shows that word instead of nothing.
-- DROP reviewed: each kind check is replaced by a wider one in the same transaction; existing rows are all TEXT.
ALTER TABLE "ChatMessage" DROP CONSTRAINT "ChatMessage_kind_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_kind_check" CHECK ("kind" IN ('TEXT', 'PHOTO'));
ALTER TABLE "AnythingChatMessage" DROP CONSTRAINT "AnythingChatMessage_kind_check";
ALTER TABLE "AnythingChatMessage" ADD CONSTRAINT "AnythingChatMessage_kind_check" CHECK ("kind" IN ('TEXT', 'PHOTO'));

-- The picture of one message. It goes with its message (RETENTION_CHAT_DAYS).
CREATE TABLE "ChatPhoto" (
  "messageId" TEXT NOT NULL,
  "bytes" BYTEA NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  CONSTRAINT "ChatPhoto_pkey" PRIMARY KEY ("messageId"),
  CONSTRAINT "ChatPhoto_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChatPhoto_size" CHECK (octet_length("bytes") BETWEEN 100 AND 400000 AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "ChatPhoto_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE TABLE "AnythingChatPhoto" (
  "messageId" TEXT NOT NULL,
  "bytes" BYTEA NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  CONSTRAINT "AnythingChatPhoto_pkey" PRIMARY KEY ("messageId"),
  CONSTRAINT "AnythingChatPhoto_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AnythingChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AnythingChatPhoto_size" CHECK (octet_length("bytes") BETWEEN 100 AND 400000 AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "AnythingChatPhoto_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);

-- Evidence on a real shop order: DELIVERY (the Rider) or RETURN (the customer, on one return).
CREATE TABLE "OrderPhoto" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "returnCaseId" TEXT,
  "stage" TEXT NOT NULL,
  "bytes" BYTEA,
  "bytesDeletedAt" TIMESTAMPTZ(3),
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrderPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrderPhoto_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "OrderPhoto_returnCaseId_fkey" FOREIGN KEY ("returnCaseId") REFERENCES "LiveReturnCase"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "OrderPhoto_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrderPhoto_stage" CHECK (("stage" = 'DELIVERY' AND "returnCaseId" IS NULL) OR ("stage" = 'RETURN' AND "returnCaseId" IS NOT NULL)),
  CONSTRAINT "OrderPhoto_bytes_or_deleted" CHECK (("bytes" IS NULL) = ("bytesDeletedAt" IS NOT NULL)),
  CONSTRAINT "OrderPhoto_size" CHECK (("bytes" IS NULL OR octet_length("bytes") BETWEEN 100 AND 400000) AND "width" BETWEEN 200 AND 1600 AND "height" BETWEEN 200 AND 1600),
  CONSTRAINT "OrderPhoto_sha256" CHECK ("sha256" ~ '^[a-f0-9]{64}$')
);
CREATE INDEX "OrderPhoto_orderId_uploadedAt_idx" ON "OrderPhoto"("orderId", "uploadedAt");
CREATE INDEX "OrderPhoto_returnCaseId_idx" ON "OrderPhoto"("returnCaseId");

-- The rules of parcel photos (20261212…): the row stays, and only its picture may be cleared, once.
CREATE FUNCTION order_photo_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Order photos are evidence: their rows are never removed (%)', TG_OP USING ERRCODE = '55000';
END $$;
CREATE TRIGGER order_photo_clear_only BEFORE UPDATE ON "OrderPhoto" FOR EACH ROW EXECUTE FUNCTION private_photo_clear_only();
CREATE TRIGGER order_photo_no_delete BEFORE DELETE ON "OrderPhoto" FOR EACH ROW EXECUTE FUNCTION order_photo_no_delete();

COMMIT;
