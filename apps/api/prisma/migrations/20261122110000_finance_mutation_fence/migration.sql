-- Row locks alone do not refresh a pre-existing SERIALIZABLE snapshot when
-- another writer uses READ COMMITTED. Touch a dedicated technical row so the
-- stale writer receives40001 and must retry against current financial facts.
-- No monetary/ledger row or existing immutable financial history is changed.
CREATE TABLE "SandboxFinanceMutationFence" (
 "intentId" TEXT PRIMARY KEY CONSTRAINT sandbox_finance_fence_intent_fkey REFERENCES "SandboxFundingIntent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 revision BIGINT NOT NULL DEFAULT 1 CHECK (revision>0)
);
INSERT INTO "SandboxFinanceMutationFence"("intentId") SELECT id FROM "SandboxFundingIntent";
CREATE FUNCTION sandbox_finance_fence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.revision<>1 THEN RAISE EXCEPTION 'Initial technical finance revision required'; END IF;
 ELSE
  IF NEW."intentId"<>OLD."intentId" OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'Monotonic technical finance revision required'; END IF;
 END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_finance_fence_guard BEFORE INSERT OR UPDATE ON "SandboxFinanceMutationFence" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_fence_guard();
CREATE TRIGGER sandbox_finance_fence_no_delete BEFORE DELETE ON "SandboxFinanceMutationFence" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE OR REPLACE FUNCTION sandbox_finance_intent_lock(intent_id text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 PERFORM i.id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=intent_id AND o."isSandbox" FOR UPDATE OF o,i;
 IF NOT FOUND THEN RAISE EXCEPTION 'Sandbox intent required'; END IF;
 INSERT INTO "SandboxFinanceMutationFence"("intentId",revision) VALUES(intent_id,1)
 ON CONFLICT("intentId") DO UPDATE SET revision="SandboxFinanceMutationFence".revision+1;
END; $$;
CREATE FUNCTION sandbox_outgoing_conflict_fences() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE incoming_id text; original_id text; target_id text;
BEGIN
 SELECT i."intentId" INTO incoming_id FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE a.id=NEW."attemptId";
 SELECT i."intentId" INTO original_id FROM "SandboxFundingOutgoingObservation" o JOIN "SandboxFundingExecutionAttempt" a ON a.id=o."attemptId" JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE o.id=NEW."observationId";
 IF incoming_id IS NULL OR original_id IS NULL THEN RAISE EXCEPTION 'Exact quarantined attempt and original observation required'; END IF;
 PERFORM o.id FROM "Order" o WHERE o.id IN (SELECT v."orderId" FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE i.id IN (incoming_id,original_id)) ORDER BY o.id FOR UPDATE;
 FOR target_id IN SELECT id FROM "SandboxFundingIntent" WHERE id IN (incoming_id,original_id) ORDER BY id LOOP
  PERFORM sandbox_finance_intent_lock(target_id);
 END LOOP;RETURN NEW;
END; $$;
-- f sorts before g: acquire both technical fences before the existing guard.
CREATE TRIGGER sandbox_outgoing_conflict_fences BEFORE INSERT ON "SandboxFundingOutgoingConflict" FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_conflict_fences();
