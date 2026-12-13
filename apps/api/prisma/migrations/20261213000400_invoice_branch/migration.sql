-- The invoice records the branch it was written from (owner decision, 13 December 2026).
--
-- A pharmacy can have more than one branch, and the delivery route needs to know which one the medicines are
-- collected from. The column is added empty, then required: there is no row in any real database yet, and a null
-- branch would mean a pharmacy leg the quote cannot price.
ALTER TABLE "PharmacyInvoice" ADD COLUMN "branchId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "PharmacyInvoice" ALTER COLUMN "branchId" DROP DEFAULT;
CREATE INDEX "PharmacyInvoice_branchId_idx" ON "PharmacyInvoice"("branchId");
