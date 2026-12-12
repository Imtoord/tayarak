-- Retention of private photos (owner decision D7/D19, docs/production/PRIVACY.md): "order anything" receipt photos
-- and parcel photos lose their picture a set time after the request or parcel finished (scripts/retention.mjs).
-- The row stays: its id, size, SHA-256, who took it and when remain as evidence that the photo existed, and the
-- receipt amount, cash ledger, history and audit log are untouched. Only the bytes are cleared, once, by the
-- tayarak_retention login (deploy/db/grants.sql); the API login still has no UPDATE or DELETE on either table.
-- Forward only and additive: no row changes, and no existing photo loses its picture here.
BEGIN;

ALTER TABLE "AnythingReceiptImage" ALTER COLUMN "bytes" DROP NOT NULL;
ALTER TABLE "AnythingReceiptImage" ADD COLUMN "bytesDeletedAt" TIMESTAMPTZ(3);
ALTER TABLE "AnythingReceiptImage" ADD CONSTRAINT "AnythingReceiptImage_bytes_or_deleted" CHECK (("bytes" IS NULL) = ("bytesDeletedAt" IS NOT NULL));

ALTER TABLE "ParcelPhoto" ALTER COLUMN "bytes" DROP NOT NULL;
ALTER TABLE "ParcelPhoto" ADD COLUMN "bytesDeletedAt" TIMESTAMPTZ(3);
ALTER TABLE "ParcelPhoto" ADD CONSTRAINT "ParcelPhoto_bytes_or_deleted" CHECK (("bytes" IS NULL) = ("bytesDeletedAt" IS NOT NULL));

-- The only change a private photo ever accepts: its picture is cleared, once, and nothing else moves.
CREATE FUNCTION private_photo_clear_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."bytes" IS NOT NULL AND NEW."bytes" IS NULL AND NEW."bytesDeletedAt" IS NOT NULL
     AND (to_jsonb(NEW) - 'bytes' - 'bytesDeletedAt') = (to_jsonb(OLD) - 'bytes' - 'bytesDeletedAt') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A private photo only has its picture cleared, once (%)', TG_TABLE_NAME USING ERRCODE = '55000';
END $$;

-- DROP reviewed: the receipt photo trigger refused every UPDATE and DELETE; it is split so that DELETE and TRUNCATE stay refused (anything_append_only, unchanged) and UPDATE may only clear the picture.
DROP TRIGGER anything_receipt_image_append_only ON "AnythingReceiptImage";
CREATE TRIGGER anything_receipt_image_no_delete BEFORE DELETE ON "AnythingReceiptImage" FOR EACH ROW EXECUTE FUNCTION anything_append_only();
CREATE TRIGGER anything_receipt_image_clear_only BEFORE UPDATE ON "AnythingReceiptImage" FOR EACH ROW EXECUTE FUNCTION private_photo_clear_only();

-- Parcel photos were append-only by grants alone; the database now also refuses any other change, and removing a row.
CREATE FUNCTION parcel_photo_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Parcel photos are evidence: their rows are never removed (%)', TG_OP USING ERRCODE = '55000';
END $$;
CREATE TRIGGER parcel_photo_clear_only BEFORE UPDATE ON "ParcelPhoto" FOR EACH ROW EXECUTE FUNCTION private_photo_clear_only();
CREATE TRIGGER parcel_photo_no_delete BEFORE DELETE ON "ParcelPhoto" FOR EACH ROW EXECUTE FUNCTION parcel_photo_no_delete();

COMMIT;
