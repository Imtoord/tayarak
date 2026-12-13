-- The pharmacy writes the invoice, not the customer (owner decision, 13 December 2026).
--
-- The request/offer shape from 20261213000100 assumed the customer sends a request and the pharmacy answers with a
-- price. The owner's model is the counter: the pharmacy receives the prescription in the thread, writes the invoice
-- itself, and the system issues a short single-use code that brings those items into the customer's basket at the
-- pharmacy's own prices. Nothing reaches dispatch until the customer accepts the basket.
--
-- This replaces the request and offer tables. They hold no rows anywhere but a development database, so dropping them
-- loses nothing; the conversation and its messages stay, and the prescription photo lives with them.
--
-- Rollback (before any row exists): drop "PharmacyInvoice" and recreate "PrescriptionRequest" and "PrescriptionOffer"
-- as 20261213000100 created them.

CREATE TABLE "PharmacyInvoice" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "codeExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "codeUsedAt" TIMESTAMPTZ(3),
    "items" JSONB NOT NULL,
    "totalPiasters" INTEGER NOT NULL,
    "needsPrescription" BOOLEAN NOT NULL DEFAULT true,
    "prescriptionKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "orderId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "PharmacyInvoice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PharmacyInvoice_code_key" ON "PharmacyInvoice"("code");
CREATE INDEX "PharmacyInvoice_vendorId_status_createdAt_idx" ON "PharmacyInvoice"("vendorId", "status", "createdAt");
CREATE INDEX "PharmacyInvoice_conversationId_createdAt_idx" ON "PharmacyInvoice"("conversationId", "createdAt");

ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- DROP reviewed: the prescription-offer tables are replaced by the pharmacy invoice flow the owner chose on
-- 13 December 2026 (the pharmacy writes the invoice, the system issues a code, the customer redeems it). No
-- production database has ever run the offer flow: these tables were only ever in the development database, so
-- nothing a customer or a pharmacy wrote is lost.
DROP TABLE "PrescriptionOffer";
DROP TABLE "PrescriptionRequest";
DROP TYPE "PrescriptionRequestStatus";
