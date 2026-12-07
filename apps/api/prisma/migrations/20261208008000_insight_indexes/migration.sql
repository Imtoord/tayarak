-- Roadmap F13: admin metrics and the audit explorer read the log by action and time, and the cash ledger by kind and time.
-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_id_idx" ON "AuditLog"("action", "createdAt", "id");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_id_idx" ON "AuditLog"("createdAt", "id");

-- CreateIndex
CREATE INDEX "CashLedgerEntry_kind_occurredAt_idx" ON "CashLedgerEntry"("kind", "occurredAt");
