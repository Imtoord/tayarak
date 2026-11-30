-- Serialize correction with new financial facts. A simple reversal is supported
-- only for a single-transfer intent; multi-event recovery needs a reviewed flow.
CREATE FUNCTION sandbox_finance_intent_lock(intent_id text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 PERFORM i.id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=intent_id AND o."isSandbox" FOR UPDATE OF o,i;
 IF NOT FOUND THEN RAISE EXCEPTION 'Sandbox intent required'; END IF;
END; $$;
CREATE FUNCTION sandbox_compensation_hold() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 IF EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=NEW."intentId" AND "reversalOfId" IS NOT NULL) THEN RAISE EXCEPTION 'Compensated intent requires reconciliation'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_transfer_compensation_hold BEFORE INSERT ON "SandboxFundingTransfer" FOR EACH ROW EXECUTE FUNCTION sandbox_compensation_hold();
CREATE OR REPLACE FUNCTION sandbox_journal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 IF NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current transaction required'; END IF;
 IF NEW."transferId" IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM "SandboxFundingTransfer" WHERE id=NEW."transferId" AND "intentId"=NEW."intentId") THEN RAISE EXCEPTION 'Transfer intent mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=NEW."intentId" AND "reversalOfId" IS NOT NULL) THEN RAISE EXCEPTION 'Compensated intent requires reconciliation'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE id=NEW."reversalOfId" AND "intentId"=NEW."intentId" AND "reversalOfId" IS NULL) THEN RAISE EXCEPTION 'Original journal intent required'; END IF;
  IF (SELECT count(*) FROM "SandboxFundingTransfer" WHERE "intentId"=NEW."intentId")<>1 THEN RAISE EXCEPTION 'Multi-transfer correction requires reconciliation workflow'; END IF;
 END IF;
 RETURN NEW;
END; $$;
