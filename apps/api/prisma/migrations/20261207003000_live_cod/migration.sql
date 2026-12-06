-- Roadmap F3h: two-person correction of the cash ledger.
-- CreateTable
CREATE TABLE "CashLedgerReversalRequest" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "approved" BOOLEAN,
    "reversalId" TEXT,

    CONSTRAINT "CashLedgerReversalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashLedgerReversalRequest_reversalId_key" ON "CashLedgerReversalRequest"("reversalId");

-- CreateIndex
CREATE INDEX "CashLedgerReversalRequest_entryId_idx" ON "CashLedgerReversalRequest"("entryId");

-- AddForeignKey
ALTER TABLE "CashLedgerReversalRequest" ADD CONSTRAINT "CashLedgerReversalRequest_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "CashLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerReversalRequest" ADD CONSTRAINT "CashLedgerReversalRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerReversalRequest" ADD CONSTRAINT "CashLedgerReversalRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CashLedgerReversalRequest" ADD CONSTRAINT "CashLedgerReversalRequest_reversalId_fkey" FOREIGN KEY ("reversalId") REFERENCES "CashLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- The decider is never the requester; a decision is all or nothing; only an approval names a reversal; one open
-- request per row; a decided request never changes again; rows are never deleted.
ALTER TABLE "CashLedgerReversalRequest" ADD CONSTRAINT "CashLedgerReversalRequest_decision_valid" CHECK (
  btrim("reason") <> ''
  AND ("decidedById" IS NULL OR "decidedById" <> "requestedById")
  AND (("decidedById" IS NULL) = ("decidedAt" IS NULL) AND ("decidedAt" IS NULL) = ("approved" IS NULL))
  AND ("reversalId" IS NULL OR "approved")
);
CREATE UNIQUE INDEX "CashLedgerReversalRequest_one_open" ON "CashLedgerReversalRequest" ("entryId") WHERE "decidedAt" IS NULL;

CREATE FUNCTION cash_ledger_reversal_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Reversal requests are kept' USING ERRCODE = '55000'; END IF;
  IF OLD."decidedAt" IS NOT NULL OR NEW."entryId" <> OLD."entryId" OR NEW."requestedById" <> OLD."requestedById"
     OR NEW."reason" <> OLD."reason" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'A reversal request is decided once and never edited' USING ERRCODE = '55000';
  END IF;
  IF NEW."reversalId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r.id = NEW."reversalId" AND r."kind" = 'REVERSAL' AND r."reversalOfId" = NEW."entryId") THEN
    RAISE EXCEPTION 'An approval must name the reversal of the requested row' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cash_ledger_reversal_request_guard BEFORE UPDATE OR DELETE ON "CashLedgerReversalRequest" FOR EACH ROW EXECUTE FUNCTION cash_ledger_reversal_request_guard();
CREATE TRIGGER cash_ledger_reversal_request_no_truncate BEFORE TRUNCATE ON "CashLedgerReversalRequest" FOR EACH STATEMENT EXECUTE FUNCTION cash_ledger_append_only();
