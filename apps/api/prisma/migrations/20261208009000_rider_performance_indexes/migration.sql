-- Roadmap F12: the Rider performance figures read one Rider's offers and delivery audit rows over a date range.
-- CreateIndex
CREATE INDEX "AuditLog_action_actorId_createdAt_idx" ON "AuditLog"("action", "actorId", "createdAt");

-- CreateIndex
CREATE INDEX "DispatchOffer_riderId_createdAt_idx" ON "DispatchOffer"("riderId", "createdAt");
