-- Financial cash recovery and a later evidence hold change dispatch capacity.
-- Touch the existing operational version under the same Rider row lock: an old
-- SERIALIZABLE dispatch snapshot must abort/retry, and old offers must rematch.
-- This counter is operational metadata, never money, earnings or commission.
CREATE FUNCTION sandbox_rider_cash_touch(intent_ids text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rider_id text;
BEGIN
 FOR rider_id IN SELECT r.id FROM "Rider" r WHERE r.id IN (
  SELECT c."riderId" FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=ANY(intent_ids) AND c."riderId" IS NOT NULL
  UNION SELECT route."riderId" FROM "DispatchRoute" route JOIN "DispatchAssignment" a ON a."routeId"=route.id JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id WHERE i.id=ANY(intent_ids)
 ) ORDER BY r.id LOOP
  UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=rider_id;
 END LOOP;
END; $$;
CREATE OR REPLACE FUNCTION sandbox_rider_money_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 PERFORM sandbox_rider_cash_touch(ARRAY[NEW."intentId"]);RETURN NEW;
END; $$;
CREATE FUNCTION sandbox_outgoing_observation_cash_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE intent_id text;
BEGIN
 SELECT i."intentId" INTO intent_id FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE a.id=NEW."attemptId";
 IF intent_id IS NULL THEN RAISE EXCEPTION 'Outgoing cash attempt required'; END IF;
 PERFORM sandbox_finance_intent_lock(intent_id);
 PERFORM sandbox_rider_cash_touch(ARRAY[intent_id]);RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_outgoing_observation_cash_fence BEFORE INSERT ON "SandboxFundingOutgoingObservation" FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_observation_cash_fence();
CREATE FUNCTION sandbox_outgoing_conflict_rider_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE incoming_id text; original_id text;
BEGIN
 SELECT i."intentId" INTO incoming_id FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE a.id=NEW."attemptId";
 SELECT i."intentId" INTO original_id FROM "SandboxFundingOutgoingObservation" o JOIN "SandboxFundingExecutionAttempt" a ON a.id=o."attemptId" JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE o.id=NEW."observationId";
 -- Existing conflict_fences trigger first locks both parents/intents in order.
 PERFORM sandbox_rider_cash_touch(ARRAY[incoming_id,original_id]);RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_outgoing_conflict_rider_fence BEFORE INSERT ON "SandboxFundingOutgoingConflict" FOR EACH ROW EXECUTE FUNCTION sandbox_outgoing_conflict_rider_fence();
