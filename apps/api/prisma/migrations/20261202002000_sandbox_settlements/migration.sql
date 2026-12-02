-- Synthetic Rider commission statements. Forward only: migrations 1-40 and every
-- recorded order, quote, delivery, custody and goods-funding fact stay intact.
-- A statement counts commission on delivery fees. It never moves real money and
-- never mixes goods principal, refunds or returns with commission.
BEGIN;

CREATE TABLE "SandboxSettlement" (
 id TEXT NOT NULL PRIMARY KEY,
 "riderId" TEXT NOT NULL REFERENCES "Rider"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderUserId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "regionId" TEXT NOT NULL REFERENCES "Region"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 cycle TEXT NOT NULL,
 "closeKind" TEXT NOT NULL,
 "periodStart" TIMESTAMPTZ(3) NOT NULL,
 "periodEnd" TIMESTAMPTZ(3) NOT NULL,
 deliveries INTEGER NOT NULL,
 "deliveryFeePiasters" BIGINT NOT NULL,
 "commissionPiasters" BIGINT NOT NULL,
 "goodsPiasters" BIGINT NOT NULL,
 note TEXT,
 "closedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "closedByRole" TEXT NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_settlement_shape CHECK (cycle IN ('WEEKLY','MONTHLY') AND "closeKind" IN ('SCHEDULED','EARLY') AND "periodStart"<"periodEnd"
  AND deliveries>=1 AND "deliveryFeePiasters">=0 AND "commissionPiasters" BETWEEN 0 AND "deliveryFeePiasters" AND "goodsPiasters">=0
  AND (note IS NULL OR char_length(note) BETWEEN 1 AND 500) AND ("closeKind"<>'EARLY' OR note IS NOT NULL))
);
CREATE UNIQUE INDEX "SandboxSettlement_riderId_periodStart_key" ON "SandboxSettlement"("riderId","periodStart");
CREATE INDEX "SandboxSettlement_regionId_occurredAt_id_idx" ON "SandboxSettlement"("regionId","occurredAt",id);
CREATE INDEX "SandboxSettlement_riderUserId_occurredAt_id_idx" ON "SandboxSettlement"("riderUserId","occurredAt",id);

-- Both keys are unique across every statement: a delivery is counted exactly once.
CREATE TABLE "SandboxSettlementLine" (
 "completionId" TEXT NOT NULL PRIMARY KEY REFERENCES "SandboxDeliveryCompletion"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "settlementId" TEXT NOT NULL REFERENCES "SandboxSettlement"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "orderId" TEXT NOT NULL UNIQUE REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "vehicleType" TEXT NOT NULL,
 "tariffVersion" INTEGER NOT NULL,
 "commissionBps" INTEGER NOT NULL,
 "deliveryFeePiasters" INTEGER NOT NULL,
 "commissionPiasters" INTEGER NOT NULL,
 "goodsPiasters" INTEGER NOT NULL,
 "vendorCount" INTEGER NOT NULL,
 "deliveredAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT sandbox_settlement_line_shape CHECK ("tariffVersion">=1 AND "commissionBps" BETWEEN 0 AND 10000 AND "deliveryFeePiasters">=0
  AND "commissionPiasters" BETWEEN 0 AND "deliveryFeePiasters" AND "goodsPiasters">=0 AND "vendorCount">=1)
);
CREATE INDEX "SandboxSettlementLine_settlementId_deliveredAt_idx" ON "SandboxSettlementLine"("settlementId","deliveredAt","completionId");

CREATE TABLE "SandboxSettlementEvent" (
 id TEXT NOT NULL PRIMARY KEY,
 "settlementId" TEXT NOT NULL REFERENCES "SandboxSettlement"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 version INTEGER NOT NULL,
 kind TEXT NOT NULL,
 "answersVersion" INTEGER,
 "amountPiasters" INTEGER,
 reason TEXT,
 note TEXT,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorRole" TEXT NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_settlement_event_shape CHECK (version>=1 AND (note IS NULL OR char_length(note) BETWEEN 1 AND 500)
  AND CASE kind
   WHEN 'CLOSED' THEN version=1 AND "answersVersion" IS NULL AND "amountPiasters" IS NULL AND reason IS NULL
   WHEN 'RIDER_DECLARED_PAYMENT' THEN "answersVersion" IS NULL AND COALESCE("amountPiasters">0,false) AND COALESCE(reason IN ('CASH','INSTAPAY','VODAFONE_CASH'),false)
   WHEN 'PAYMENT_CONFIRMED' THEN "answersVersion" IS NOT NULL AND COALESCE("amountPiasters">0,false) AND reason IS NULL
   WHEN 'PAYMENT_REJECTED' THEN "answersVersion" IS NOT NULL AND "amountPiasters" IS NULL AND reason IS NULL AND note IS NOT NULL
   WHEN 'ADJUSTMENT_PROPOSED' THEN "answersVersion" IS NULL AND COALESCE("amountPiasters"<>0,false) AND note IS NOT NULL
    AND COALESCE(reason IN ('CANCELLED_AFTER_DELIVERY','DELIVERY_PROBLEM','WRONG_FEE','COMPENSATION','OTHER'),false)
   WHEN 'ADJUSTMENT_APPROVED' THEN "answersVersion" IS NOT NULL AND COALESCE("amountPiasters"<>0,false) AND reason IS NULL
   WHEN 'ADJUSTMENT_REJECTED' THEN "answersVersion" IS NOT NULL AND "amountPiasters" IS NULL AND reason IS NULL AND note IS NOT NULL
   WHEN 'RIDER_DISPUTED' THEN "answersVersion" IS NULL AND "amountPiasters" IS NULL AND reason IS NULL AND note IS NOT NULL
   WHEN 'DISPUTE_ANSWERED' THEN "answersVersion" IS NOT NULL AND "amountPiasters" IS NULL AND reason IS NULL AND note IS NOT NULL
   ELSE false END)
);
CREATE UNIQUE INDEX "SandboxSettlementEvent_settlementId_version_key" ON "SandboxSettlementEvent"("settlementId",version);
-- One answer per payment, adjustment or dispute.
CREATE UNIQUE INDEX "SandboxSettlementEvent_settlementId_answersVersion_key" ON "SandboxSettlementEvent"("settlementId","answersVersion");

-- Egyptian business periods: weeks start Saturday 00:00 and months on day 1,
-- both in Africa/Cairo wall time, so summer-time changes cannot move a boundary.
CREATE FUNCTION sandbox_settlement_period(cycle text, moment timestamptz) RETURNS TABLE(period_start timestamptz, period_end timestamptz) LANGUAGE sql STABLE AS $$
 WITH local AS (SELECT (moment AT TIME ZONE 'Africa/Cairo')::date AS day),
 first AS (SELECT CASE cycle WHEN 'WEEKLY' THEN day-((extract(isodow FROM day)::int+1)%7) WHEN 'MONTHLY' THEN date_trunc('month',day::timestamp)::date END AS day FROM local)
 SELECT day::timestamp AT TIME ZONE 'Africa/Cairo',
  (CASE cycle WHEN 'WEEKLY' THEN day::timestamp+interval '7 days' ELSE day::timestamp+interval '1 month' END) AT TIME ZONE 'Africa/Cairo' FROM first;
$$;

-- Commission comes only from the order's own historical snapshot.
CREATE FUNCTION sandbox_settlement_unsettled(rider_id text) RETURNS TABLE("completionId" text,"orderId" text,"vehicleType" text,"tariffVersion" integer,"commissionBps" integer,
 "deliveryFeePiasters" integer,"commissionPiasters" integer,"goodsPiasters" integer,"vendorCount" integer,"deliveredAt" timestamptz) LANGUAGE sql STABLE AS $$
 SELECT c.id,o.id,o."chosenVehicleType"::text,o."pricingRuleVersion",o."commissionBpsSnapshot",o."deliveryFeePiasters",o."commissionPiasters",o."productsTotalPiasters",
  jsonb_array_length(c."vendorOrderIds"),c."occurredAt"
 FROM "SandboxDeliveryCompletion" c JOIN "Order" o ON o.id=c."orderId"
 WHERE c."riderId"=rider_id AND NOT EXISTS(SELECT 1 FROM "SandboxSettlementLine" l WHERE l."completionId"=c.id);
$$;

-- The next statement starts where the last one ended, or at the start of the
-- business period holding the oldest delivery that was never counted.
CREATE FUNCTION sandbox_settlement_next(rider_id text) RETURNS TABLE("periodStart" timestamptz,"periodEnd" timestamptz) LANGUAGE sql STABLE AS $$
 WITH base AS (SELECT r."settlementCycle"::text AS cycle,(SELECT min("deliveredAt") FROM sandbox_settlement_unsettled(r.id)) AS oldest,
   (SELECT max("periodEnd") FROM "SandboxSettlement" WHERE "riderId"=r.id) AS last_end FROM "Rider" r WHERE r.id=rider_id)
 SELECT GREATEST(p.period_start,b.last_end),p.period_end FROM base b,LATERAL sandbox_settlement_period(b.cycle,GREATEST(b.oldest,b.last_end)) p WHERE b.oldest IS NOT NULL;
$$;

-- Positive: the Rider still owes commission. Negative: a credit for the Rider.
CREATE FUNCTION sandbox_settlement_balance(settlement_id text) RETURNS bigint LANGUAGE sql STABLE AS $$
 SELECT s."commissionPiasters"+COALESCE((SELECT sum(CASE e.kind WHEN 'ADJUSTMENT_APPROVED' THEN e."amountPiasters" WHEN 'PAYMENT_CONFIRMED' THEN -e."amountPiasters" ELSE 0 END)
  FROM "SandboxSettlementEvent" e WHERE e."settlementId"=s.id),0)::bigint FROM "SandboxSettlement" s WHERE s.id=settlement_id;
$$;
CREATE FUNCTION sandbox_settlement_open(settlement_id text, event_kind text) RETURNS TABLE(version integer,"amountPiasters" integer,"actorId" text) LANGUAGE sql STABLE AS $$
 SELECT e.version,e."amountPiasters",e."actorId" FROM "SandboxSettlementEvent" e WHERE e."settlementId"=settlement_id AND e.kind=event_kind
  AND NOT EXISTS(SELECT 1 FROM "SandboxSettlementEvent" a WHERE a."settlementId"=settlement_id AND a."answersVersion"=e.version);
$$;
CREATE FUNCTION sandbox_settlement_staff(actor_id text, actor_role text, region_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "User" u WHERE u.id=actor_id AND u."isActive" AND u.role::text=actor_role
  AND (u.role='SUPER_ADMIN' OR (u.role IN ('FINANCE','ADMIN') AND EXISTS(SELECT 1 FROM "RegionMembership" m WHERE m."userId"=u.id AND m."regionId"=region_id))));
$$;

CREATE FUNCTION sandbox_settlement_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Synthetic settlement history is append only' USING ERRCODE='P0001'; END; $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['SandboxSettlement','SandboxSettlementLine','SandboxSettlementEvent'] LOOP
  EXECUTE format('CREATE TRIGGER sandbox_settlement_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sandbox_settlement_immutable()',t);
  EXECUTE format('CREATE TRIGGER sandbox_bulk_truncate_guard BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION sandbox_bulk_truncate_guard()',t);
  EXECUTE format('CREATE TRIGGER a_sandbox_delivery_target_scope BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_target_scope_guard()',t);
 END LOOP;
END $$;

CREATE FUNCTION sandbox_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rider record; period record; facts record;
BEGIN
 NEW."occurredAt"=transaction_timestamp();NEW."createdTransactionId"=txid_current();
 SELECT * INTO rider FROM "Rider" WHERE id=NEW."riderId" FOR UPDATE;
 IF NOT FOUND OR rider."userId"<>NEW."riderUserId" OR rider."regionId"<>NEW."regionId" OR rider."settlementCycle"::text<>NEW.cycle
  OR NOT sandbox_settlement_staff(NEW."closedById",NEW."closedByRole",NEW."regionId")
 THEN RAISE EXCEPTION 'Current Rider and regional finance staff required' USING ERRCODE='P0001'; END IF;
 SELECT * INTO period FROM sandbox_settlement_next(NEW."riderId");
 IF period."periodStart" IS NULL OR NEW."periodStart"<>period."periodStart"
  OR (NEW."closeKind"='SCHEDULED' AND (NEW."periodEnd"<>period."periodEnd" OR NEW."periodEnd">transaction_timestamp()))
  -- An early close cuts the running period at this instant; the rest follows on.
  OR (NEW."closeKind"='EARLY' AND (NEW."periodEnd"<>transaction_timestamp()::timestamptz(3) OR NEW."periodEnd">=period."periodEnd"))
 THEN RAISE EXCEPTION 'Exact next settlement period required' USING ERRCODE='P0001'; END IF;
 SELECT count(*)::int AS n,COALESCE(sum("deliveryFeePiasters"),0)::bigint AS fee,COALESCE(sum("commissionPiasters"),0)::bigint AS commission,COALESCE(sum("goodsPiasters"),0)::bigint AS goods
  INTO facts FROM sandbox_settlement_unsettled(NEW."riderId") WHERE "deliveredAt"<NEW."periodEnd";
 IF facts.n<>NEW.deliveries OR facts.fee<>NEW."deliveryFeePiasters" OR facts.commission<>NEW."commissionPiasters" OR facts.goods<>NEW."goodsPiasters"
 THEN RAISE EXCEPTION 'Exact settlement totals required' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_settlement_guard BEFORE INSERT ON "SandboxSettlement" FOR EACH ROW EXECUTE FUNCTION sandbox_settlement_guard();

CREATE FUNCTION sandbox_settlement_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxSettlement" s JOIN LATERAL sandbox_settlement_unsettled(s."riderId") u ON u."completionId"=NEW."completionId"
  WHERE s.id=NEW."settlementId" AND s."createdTransactionId"=txid_current() AND u."deliveredAt"<s."periodEnd"
  AND (u."orderId",u."vehicleType",u."tariffVersion",u."commissionBps",u."deliveryFeePiasters",u."commissionPiasters",u."goodsPiasters",u."vendorCount",u."deliveredAt")
   IS NOT DISTINCT FROM (NEW."orderId",NEW."vehicleType",NEW."tariffVersion",NEW."commissionBps",NEW."deliveryFeePiasters",NEW."commissionPiasters",NEW."goodsPiasters",NEW."vendorCount",NEW."deliveredAt"))
 THEN RAISE EXCEPTION 'Exact uncounted delivery required' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_settlement_line_guard BEFORE INSERT ON "SandboxSettlementLine" FOR EACH ROW EXECUTE FUNCTION sandbox_settlement_line_guard();

-- Checked at commit: a statement equals the sum of its own lines and is opened.
CREATE FUNCTION sandbox_settlement_complete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT (count(*)::int,COALESCE(sum("deliveryFeePiasters"),0)::bigint,COALESCE(sum("commissionPiasters"),0)::bigint,COALESCE(sum("goodsPiasters"),0)::bigint) FROM "SandboxSettlementLine" WHERE "settlementId"=NEW.id)
  IS DISTINCT FROM (NEW.deliveries,NEW."deliveryFeePiasters",NEW."commissionPiasters",NEW."goodsPiasters")
  OR NOT EXISTS(SELECT 1 FROM "SandboxSettlementEvent" WHERE "settlementId"=NEW.id AND version=1 AND kind='CLOSED')
 THEN RAISE EXCEPTION 'Complete settlement lines required' USING ERRCODE='P0001'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_settlement_complete AFTER INSERT ON "SandboxSettlement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_settlement_complete();

CREATE FUNCTION sandbox_settlement_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target record; last_version integer; balance bigint; answered record; wanted text; waiting bigint;
BEGIN
 NEW."occurredAt"=transaction_timestamp();NEW."createdTransactionId"=txid_current();
 SELECT * INTO target FROM "SandboxSettlement" WHERE id=NEW."settlementId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Settlement required' USING ERRCODE='P0001'; END IF;
 PERFORM id FROM "Rider" WHERE id=target."riderId" FOR UPDATE;
 SELECT max(version) INTO last_version FROM "SandboxSettlementEvent" WHERE "settlementId"=target.id;
 IF NEW.version<>COALESCE(last_version,0)+1 THEN RAISE EXCEPTION 'Settlement changed; refresh' USING ERRCODE='P0001'; END IF;
 IF NEW.kind='CLOSED' THEN
  IF target."createdTransactionId"<>txid_current() OR NEW."actorId"<>target."closedById" OR NEW."actorRole"<>target."closedByRole" THEN RAISE EXCEPTION 'Closing actor required' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.kind LIKE 'RIDER\_%' THEN
  IF NOT EXISTS(SELECT 1 FROM "User" WHERE id=NEW."actorId" AND id=target."riderUserId" AND "isActive" AND role::text='RIDER' AND NEW."actorRole"='RIDER') THEN RAISE EXCEPTION 'Original Rider required' USING ERRCODE='P0001'; END IF;
 ELSIF NOT sandbox_settlement_staff(NEW."actorId",NEW."actorRole",target."regionId") THEN RAISE EXCEPTION 'Regional finance staff required' USING ERRCODE='P0001'; END IF;
 balance=sandbox_settlement_balance(target.id);
 IF NEW.kind='RIDER_DECLARED_PAYMENT' THEN
  SELECT COALESCE(sum("amountPiasters"),0) INTO waiting FROM sandbox_settlement_open(target.id,'RIDER_DECLARED_PAYMENT');
  IF NEW."amountPiasters"+waiting>balance THEN RAISE EXCEPTION 'Declared payments exceed the amount due' USING ERRCODE='P0001'; END IF;
 ELSIF NEW.kind='RIDER_DISPUTED' AND EXISTS(SELECT 1 FROM sandbox_settlement_open(target.id,'RIDER_DISPUTED')) THEN RAISE EXCEPTION 'Dispute already open' USING ERRCODE='P0001';
 ELSIF NEW.kind='ADJUSTMENT_PROPOSED' AND (EXISTS(SELECT 1 FROM sandbox_settlement_open(target.id,'ADJUSTMENT_PROPOSED')) OR abs(NEW."amountPiasters"::bigint)>target."deliveryFeePiasters") THEN
  RAISE EXCEPTION 'One adjustment within the delivery fees required' USING ERRCODE='P0001';
 END IF;
 IF NEW."answersVersion" IS NOT NULL THEN
  wanted=CASE WHEN NEW.kind LIKE 'PAYMENT\_%' THEN 'RIDER_DECLARED_PAYMENT' WHEN NEW.kind LIKE 'ADJUSTMENT\_%' THEN 'ADJUSTMENT_PROPOSED' ELSE 'RIDER_DISPUTED' END;
  SELECT * INTO answered FROM sandbox_settlement_open(target.id,wanted) o WHERE o.version=NEW."answersVersion";
  IF NOT FOUND OR (NEW.kind IN ('PAYMENT_CONFIRMED','ADJUSTMENT_APPROVED') AND NEW."amountPiasters"<>answered."amountPiasters")
   OR (NEW.kind='PAYMENT_CONFIRMED' AND NEW."amountPiasters">balance)
  THEN RAISE EXCEPTION 'Exact open settlement item required' USING ERRCODE='P0001'; END IF;
  -- Two people are needed before commission can change.
  IF NEW.kind='ADJUSTMENT_APPROVED' AND answered."actorId"=NEW."actorId" THEN RAISE EXCEPTION 'Independent adjustment approval required' USING ERRCODE='P0001'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_settlement_event_guard BEFORE INSERT ON "SandboxSettlementEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_settlement_event_guard();

CREATE FUNCTION sandbox_settlement_event_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('settlement:'||NEW.id,NEW."actorId",'SANDBOX_SETTLEMENT_'||NEW.kind,'SandboxSettlement',NEW."settlementId",
  jsonb_build_object('version',NEW.version,'answersVersion',NEW."answersVersion",'amountPiasters',NEW."amountPiasters",'reason',NEW.reason,'realMoneyMoved',false));
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_settlement_event_audit AFTER INSERT ON "SandboxSettlementEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_settlement_event_audit();
COMMIT;
