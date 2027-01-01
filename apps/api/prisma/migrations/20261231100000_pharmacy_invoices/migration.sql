-- Pharmacy invoices (owner, 31 December 2026; docs/production/PHARMACY_INVOICES.md): the pharmacist reads the customer's
-- prescription in the conversation and answers with a numbered, priced invoice; the customer adds it to the normal cart.
-- Closed: it needs PHARMACY_INVOICES_ENABLED=true on the server and the region switch below, which starts closed.
-- The medicines' names live only here. The order line says «طلب صيدلية RX-…» and an amount, so no other screen shows them.

ALTER TYPE "RegionService" ADD VALUE 'PHARMACY_INVOICES';

CREATE TYPE "PharmacyInvoiceStatus" AS ENUM ('SENT', 'ORDERED', 'CANCELLED');

CREATE TABLE "PharmacyInvoice" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "status" "PharmacyInvoiceStatus" NOT NULL DEFAULT 'SENT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "totalPiasters" INTEGER NOT NULL,
    "note" TEXT,
    "replacesId" TEXT,
    "cartId" TEXT,
    "orderItemId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMPTZ(3),
    "detailsDeletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PharmacyInvoice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PharmacyInvoice_number_check" CHECK ("number" ~ '^RX-[1-9][0-9]{5}$'),
    CONSTRAINT "PharmacyInvoice_values_check" CHECK ("totalPiasters" > 0 AND "version" >= 0),
    -- Ordered means one order line, and only a waiting invoice can sit in a cart.
    CONSTRAINT "PharmacyInvoice_state_check" CHECK (
      ("status" = 'ORDERED') = ("orderItemId" IS NOT NULL) AND ("status" = 'SENT') = ("closedAt" IS NULL)
      AND ("cartId" IS NULL OR "status" = 'SENT') AND ("detailsDeletedAt" IS NULL OR "status" <> 'SENT'))
);

CREATE TABLE "PharmacyInvoiceLine" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unitPricePiasters" INTEGER NOT NULL,
    "substitute" BOOLEAN NOT NULL DEFAULT false,
    "unavailable" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PharmacyInvoiceLine_pkey" PRIMARY KEY ("id"),
    -- A medicine the pharmacy does not have is named without a price and never counted.
    CONSTRAINT "PharmacyInvoiceLine_values_check" CHECK ("position" >= 0 AND btrim("name") <> '' AND "qty" > 0
      AND (("unavailable" AND "unitPricePiasters" = 0 AND NOT "substitute") OR (NOT "unavailable" AND "unitPricePiasters" > 0)))
);

CREATE UNIQUE INDEX "PharmacyInvoice_number_key" ON "PharmacyInvoice"("number");
CREATE UNIQUE INDEX "PharmacyInvoice_messageId_key" ON "PharmacyInvoice"("messageId");
CREATE UNIQUE INDEX "PharmacyInvoice_replacesId_key" ON "PharmacyInvoice"("replacesId");
CREATE UNIQUE INDEX "PharmacyInvoice_orderItemId_key" ON "PharmacyInvoice"("orderItemId");
CREATE UNIQUE INDEX "PharmacyInvoiceLine_invoiceId_position_key" ON "PharmacyInvoiceLine"("invoiceId", "position");
CREATE INDEX "PharmacyInvoice_branchId_createdAt_idx" ON "PharmacyInvoice"("branchId", "createdAt");
CREATE INDEX "PharmacyInvoice_customerId_createdAt_idx" ON "PharmacyInvoice"("customerId", "createdAt");
CREATE INDEX "PharmacyInvoice_conversationId_idx" ON "PharmacyInvoice"("conversationId");
CREATE INDEX "PharmacyInvoice_cartId_idx" ON "PharmacyInvoice"("cartId");

ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PharmacyConversation"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "PharmacyChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "PharmacyInvoice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PharmacyInvoiceLine" ADD CONSTRAINT "PharmacyInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "PharmacyInvoice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- An invoice is for the customer and the pharmacy of its conversation, and its cart is that customer's.
CREATE FUNCTION pharmacy_invoice_parties() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "PharmacyConversation" c JOIN "VendorBranch" b ON b.id = c."branchId" JOIN "Vendor" v ON v.id = b."vendorId"
      WHERE c.id = NEW."conversationId" AND c."customerId" = NEW."customerId" AND c."branchId" = NEW."branchId" AND v."category" = 'PHARMACY')
     OR (NEW."replacesId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PharmacyInvoice" o WHERE o.id = NEW."replacesId" AND o."conversationId" = NEW."conversationId" AND o."status" = 'CANCELLED')) THEN
    RAISE EXCEPTION 'A pharmacy invoice belongs to its conversation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER pharmacy_invoice_parties BEFORE INSERT ON "PharmacyInvoice" FOR EACH ROW EXECUTE FUNCTION pharmacy_invoice_parties();

-- What was sent never changes: a correction is a new invoice. It is ordered or cancelled once, and never reopened.
CREATE FUNCTION pharmacy_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Pharmacy invoices are kept' USING ERRCODE = '55000'; END IF;
  IF ROW(NEW."id", NEW."number", NEW."conversationId", NEW."customerId", NEW."branchId", NEW."issuedById", NEW."totalPiasters", NEW."replacesId", NEW."createdAt")
     IS DISTINCT FROM ROW(OLD."id", OLD."number", OLD."conversationId", OLD."customerId", OLD."branchId", OLD."issuedById", OLD."totalPiasters", OLD."replacesId", OLD."createdAt")
     OR (NEW."messageId" IS DISTINCT FROM OLD."messageId" AND NEW."messageId" IS NOT NULL AND OLD."messageId" IS NOT NULL)
     OR (NEW."note" IS DISTINCT FROM OLD."note" AND NEW."detailsDeletedAt" IS NULL)
     OR (OLD."detailsDeletedAt" IS NOT NULL AND NEW."detailsDeletedAt" IS DISTINCT FROM OLD."detailsDeletedAt")
     OR (OLD."status" <> 'SENT' AND ROW(NEW."status", NEW."orderItemId", NEW."closedAt") IS DISTINCT FROM ROW(OLD."status", OLD."orderItemId", OLD."closedAt")) THEN
    RAISE EXCEPTION 'A sent pharmacy invoice never changes and is closed once' USING ERRCODE = '55000';
  END IF;
  IF NEW."cartId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Cart" WHERE id = NEW."cartId" AND "customerId" = NEW."customerId") THEN
    RAISE EXCEPTION 'A pharmacy invoice goes only into its own customer''s cart' USING ERRCODE = '23514';
  END IF;
  IF NEW."orderItemId" IS DISTINCT FROM OLD."orderItemId" AND NOT EXISTS (
      SELECT 1 FROM "OrderItem" i JOIN "VendorOrder" v ON v.id = i."vendorOrderId" JOIN "Order" o ON o.id = v."orderId"
      WHERE i.id = NEW."orderItemId" AND i."productId" IS NULL AND i."totalPiasters" = NEW."totalPiasters" AND v."branchId" = NEW."branchId" AND o."customerId" = NEW."customerId") THEN
    RAISE EXCEPTION 'A pharmacy invoice is ordered by its customer, from its pharmacy, at its total' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER pharmacy_invoice_guard BEFORE UPDATE OR DELETE ON "PharmacyInvoice" FOR EACH ROW EXECUTE FUNCTION pharmacy_invoice_guard();

-- Lines are written with their invoice and never edited. They may be deleted only once their details were marked deleted.
CREATE FUNCTION pharmacy_invoice_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM "PharmacyInvoice" WHERE id = OLD."invoiceId" AND "detailsDeletedAt" IS NOT NULL) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Pharmacy invoice lines never change' USING ERRCODE = '55000';
END; $$;
CREATE TRIGGER pharmacy_invoice_line_guard BEFORE UPDATE OR DELETE ON "PharmacyInvoiceLine" FOR EACH ROW EXECUTE FUNCTION pharmacy_invoice_line_guard();

-- The total is exactly its available lines, checked at commit; so a priced line cannot be added to an invoice later either.
CREATE FUNCTION pharmacy_invoice_total_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE invoice_id text;
BEGIN
  IF TG_TABLE_NAME = 'PharmacyInvoice' THEN invoice_id := NEW."id"; ELSE invoice_id := NEW."invoiceId"; END IF;
  IF (SELECT "totalPiasters"::bigint FROM "PharmacyInvoice" WHERE id = invoice_id)
     IS DISTINCT FROM (SELECT sum("qty"::bigint * "unitPricePiasters") FROM "PharmacyInvoiceLine" WHERE "invoiceId" = invoice_id) THEN
    RAISE EXCEPTION 'A pharmacy invoice totals its available lines' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER pharmacy_invoice_total_consistent AFTER INSERT ON "PharmacyInvoice" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_invoice_total_check();
CREATE CONSTRAINT TRIGGER pharmacy_invoice_line_total_consistent AFTER INSERT ON "PharmacyInvoiceLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_invoice_total_check();
