CREATE TABLE "SandboxFundingInstruction" (
 id TEXT PRIMARY KEY, "intentId" TEXT NOT NULL REFERENCES "SandboxFundingIntent"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 flow TEXT NOT NULL, "amountPiasters" INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EGP', "isSandbox" BOOLEAN NOT NULL DEFAULT true,
 "beneficiaryKind" TEXT NOT NULL, "beneficiaryId" TEXT NOT NULL, "beneficiaryLabel" TEXT NOT NULL,
 "fundsAvailableSnapshotPiasters" INTEGER NOT NULL, "expectedTransferCount" INTEGER NOT NULL,
 "createdById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMPTZ(3) NOT NULL DEFAULT (statement_timestamp() + interval '20 minutes'),
 CONSTRAINT sandbox_instruction_values CHECK ("amountPiasters">0 AND currency='EGP' AND "isSandbox" AND "fundsAvailableSnapshotPiasters">=0 AND "expectedTransferCount">=0 AND flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER'))
);
CREATE INDEX "SandboxFundingInstruction_intentId_createdAt_id_idx" ON "SandboxFundingInstruction"("intentId","createdAt",id);
CREATE TABLE "SandboxFundingInstructionEvent" (
 id TEXT PRIMARY KEY, "instructionId" TEXT NOT NULL REFERENCES "SandboxFundingInstruction"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 version INTEGER NOT NULL, state TEXT NOT NULL, "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT sandbox_instruction_event_values CHECK (version BETWEEN 1 AND 3 AND state IN ('PROPOSED','APPROVED','REJECTED','CANCELLED'))
);
CREATE UNIQUE INDEX "SandboxFundingInstructionEvent_instructionId_version_key" ON "SandboxFundingInstructionEvent"("instructionId",version);
CREATE TRIGGER sandbox_instruction_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingInstruction" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE TRIGGER sandbox_instruction_event_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingInstructionEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp() $$;
CREATE FUNCTION sandbox_instruction_actor(actor_id text,region_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "User" u WHERE u.id=actor_id AND u."isActive" AND (u.role='SUPER_ADMIN' OR (u.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" WHERE "userId"=u.id AND "regionId"=region_id))));
$$;
CREATE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 SELECT i.*,o."customerId",o."regionId",b.id AS branch_id,b.label AS branch_label,m.name AS merchant_name INTO scope
 FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId" JOIN "User" c ON c.id=o."customerId"
 WHERE i.id=intent_id AND i."isSandbox" AND o."isSandbox" AND i.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER')
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=b.id AND b."regionId"=o."regionId" AND m.category<>'PHARMACY' AND c."isActive" AND c.role='CUSTOMER'
 AND o.status IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY') AND v.status IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP')
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=i.id AND "reversalOfId" IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=v.id AND (status<>'UNPAID' OR "paidAt" IS NOT NULL));
 IF NOT FOUND THEN RAISE EXCEPTION 'Current platform instruction context required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t WHERE t."intentId"=intent_id AND NOT EXISTS(SELECT 1 FROM "SandboxFundingConfirmation" f WHERE f."transferId"=t.id)) THEN RAISE EXCEPTION 'Canonical fund reconciliation required'; END IF;
 SELECT count(*)::int,COALESCE(sum(CASE WHEN t.flow='CUSTOMER_TO_PLATFORM' THEN t."amountPiasters" WHEN t.flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER') THEN -t."amountPiasters" ELSE 0 END),0),
 COALESCE(sum(CASE WHEN t.flow IN ('CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT','PLATFORM_TO_MERCHANT') THEN t."amountPiasters" ELSE 0 END),0)
 INTO transfer_count,held,received FROM "SandboxFundingTransfer" t WHERE t."intentId"=intent_id;
 IF scope.mode='PLATFORM_MERCHANT' THEN
  flow='PLATFORM_TO_MERCHANT';kind='MERCHANT_BRANCH';party_id=scope.branch_id;label=scope.merchant_name||' • '||scope.branch_label;payable=scope."expectedPiasters"-received;
 ELSE
  SELECT count(DISTINCT c."riderId")::int INTO profiles FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=intent_id AND c.flow='RIDER_TO_MERCHANT';
  IF profiles<>1 THEN RAISE EXCEPTION 'One exact canonical rider beneficiary required'; END IF;
  SELECT r.id,u."displayName" INTO receiver FROM "Rider" r JOIN "User" u ON u.id=r."userId" WHERE u."isActive" AND u.role='RIDER' AND r.id IN (SELECT c."riderId" FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=intent_id AND c.flow='RIDER_TO_MERCHANT');
  IF NOT FOUND THEN RAISE EXCEPTION 'Current canonical rider beneficiary required'; END IF;
  SELECT COALESCE(sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" WHEN c.flow IN ('CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER') THEN -c."amountPiasters" ELSE 0 END),0) INTO recovered
  FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=intent_id AND c."riderId"=receiver.id;
  flow='PLATFORM_TO_RIDER';kind='RIDER';party_id=receiver.id;label=receiver."displayName";payable=recovered;
 END IF;
 SELECT COALESCE(sum(x."amountPiasters"),0) INTO reserved FROM "SandboxFundingInstruction" x
 JOIN LATERAL(SELECT e.state FROM "SandboxFundingInstructionEvent" e WHERE e."instructionId"=x.id ORDER BY e.version DESC LIMIT 1) last ON true
 WHERE x."intentId"=intent_id AND (except_id IS NULL OR x.id<>except_id) AND x."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED');
 funds=greatest(0,held-reserved);payable=greatest(0,payable-reserved);RETURN NEXT;
END; $$;
CREATE FUNCTION sandbox_instruction_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE budget record; region_id text;
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=NEW."intentId";
 IF NOT sandbox_instruction_actor(NEW."createdById",region_id) THEN RAISE EXCEPTION 'Current instruction creator required'; END IF;
 SELECT * INTO budget FROM sandbox_instruction_budget(NEW."intentId");
 IF NEW.flow<>budget.flow OR NEW."beneficiaryKind"<>budget.kind OR NEW."beneficiaryId"<>budget.party_id OR NEW."beneficiaryLabel"<>budget.label OR NEW."expectedTransferCount"<>budget.transfer_count OR NEW."fundsAvailableSnapshotPiasters"<>budget.funds OR NEW."amountPiasters">least(budget.funds,budget.payable) THEN RAISE EXCEPTION 'Exact funded beneficiary reservation required'; END IF;
 NEW."createdAt"=sandbox_instruction_now();NEW."expiresAt"=NEW."createdAt"+interval '20 minutes';RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_instruction_guard BEFORE INSERT ON "SandboxFundingInstruction" FOR EACH ROW EXECUTE FUNCTION sandbox_instruction_guard();
CREATE FUNCTION sandbox_instruction_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header record; previous record; region_id text; budget record;
BEGIN
 SELECT * INTO header FROM "SandboxFundingInstruction" WHERE id=NEW."instructionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Instruction required'; END IF;
 PERFORM sandbox_finance_intent_lock(header."intentId");
 SELECT o."regionId" INTO region_id FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" WHERE i.id=header."intentId";
 IF NOT sandbox_instruction_actor(NEW."actorId",region_id) THEN RAISE EXCEPTION 'Current instruction reviewer required'; END IF;
 SELECT * INTO previous FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=NEW."instructionId" ORDER BY version DESC LIMIT 1;
 IF NOT FOUND THEN
  IF NEW.version<>1 OR NEW.state<>'PROPOSED' OR NEW."actorId"<>header."createdById" THEN RAISE EXCEPTION 'Atomic initial instruction event required'; END IF;
 ELSE
  IF NEW.version<>previous.version+1 OR previous.state IN ('REJECTED','CANCELLED') OR NEW.state='PROPOSED' OR previous.state='APPROVED' AND NEW.state<>'CANCELLED' THEN RAISE EXCEPTION 'Stale instruction transition'; END IF;
  IF NEW.state IN ('APPROVED','REJECTED') AND NEW."actorId"=header."createdById" THEN RAISE EXCEPTION 'Independent instruction reviewer required'; END IF;
  IF NEW.state='APPROVED' THEN
   IF header."expiresAt"<=sandbox_instruction_now() OR NOT sandbox_instruction_actor(header."createdById",region_id) THEN RAISE EXCEPTION 'Current unexpired instruction creator required'; END IF;
   SELECT * INTO budget FROM sandbox_instruction_budget(header."intentId",header.id);
   IF header.flow<>budget.flow OR header."beneficiaryId"<>budget.party_id OR header."beneficiaryKind"<>budget.kind OR header."amountPiasters">least(budget.funds,budget.payable) THEN RAISE EXCEPTION 'Current funded beneficiary reservation required'; END IF;
  END IF;
 END IF;
 NEW."createdAt"=sandbox_instruction_now();RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_instruction_event_guard BEFORE INSERT ON "SandboxFundingInstructionEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_instruction_event_guard();
CREATE FUNCTION sandbox_instruction_initial_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=NEW.id AND version=1 AND state='PROPOSED' AND "actorId"=NEW."createdById") THEN RAISE EXCEPTION 'Atomic initial instruction event required'; END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_instruction_initial_event AFTER INSERT ON "SandboxFundingInstruction" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_instruction_initial_event();
