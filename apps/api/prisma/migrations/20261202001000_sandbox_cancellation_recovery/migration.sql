-- Synthetic cancellation recovery, branch returns and disputes. Forward only:
-- migrations 1-39 and every recorded custody/delivery/finance fact stay intact.
-- A return case never moves money, promises a refund or rewrites history.
BEGIN;

-- Append-only, region-owned policy versions. No policy row means customer
-- returns after delivery stay closed for that region.
CREATE TABLE "SandboxReturnPolicy" (
 id TEXT NOT NULL PRIMARY KEY,
 "regionId" TEXT NOT NULL REFERENCES "Region"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 version INTEGER NOT NULL,
 "windowHours" INTEGER NOT NULL,
 "changedMindCategories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
 reason TEXT NOT NULL,
 "createdById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 CONSTRAINT sandbox_return_policy_shape CHECK (version>=1 AND "windowHours" BETWEEN 1 AND 720
  AND "changedMindCategories" <@ ARRAY['RESTAURANT','GROCERY','BAKERY','OTHER']::TEXT[] AND char_length(reason) BETWEEN 1 AND 500)
);
CREATE UNIQUE INDEX "SandboxReturnPolicy_regionId_version_key" ON "SandboxReturnPolicy"("regionId",version);

-- The audited closure that lets a cancelled master leave a shared route
-- without dropping any sibling stop.
CREATE TABLE "SandboxCancellationRelease" (
 id TEXT NOT NULL PRIMARY KEY,
 "cancellationId" TEXT NOT NULL UNIQUE REFERENCES "CancellationRequest"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "orderId" TEXT NOT NULL UNIQUE REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "orderVersion" INTEGER NOT NULL,
 "assignmentId" TEXT UNIQUE REFERENCES "DispatchAssignment"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "routeId" TEXT REFERENCES "DispatchRoute"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "routeVersion" INTEGER,
 "routeBefore" JSONB,
 "routeAfter" JSONB,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorRole" TEXT NOT NULL,
 note TEXT NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_cancellation_release_shape CHECK ("orderVersion">=0 AND "actorRole" IN ('ADMIN','SUPER_ADMIN') AND char_length(note) BETWEEN 1 AND 500
  AND ("assignmentId" IS NULL)=("routeId" IS NULL) AND ("routeId" IS NULL)=("routeVersion" IS NULL)
  AND ("routeId" IS NULL)=("routeBefore" IS NULL) AND ("routeId" IS NULL)=("routeAfter" IS NULL))
);
CREATE INDEX "SandboxCancellationRelease_routeId_routeVersion_idx" ON "SandboxCancellationRelease"("routeId","routeVersion");

CREATE TABLE "SandboxReturnCase" (
 id TEXT NOT NULL PRIMARY KEY,
 origin TEXT NOT NULL,
 "orderId" TEXT NOT NULL REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "vendorOrderId" TEXT NOT NULL UNIQUE REFERENCES "VendorOrder"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "branchId" TEXT NOT NULL REFERENCES "VendorBranch"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "regionId" TEXT NOT NULL REFERENCES "Region"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "customerId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "cancellationId" TEXT REFERENCES "CancellationRequest"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderId" TEXT REFERENCES "Rider"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderUserId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "policyVersion" INTEGER,
 reason TEXT NOT NULL,
 items JSONB NOT NULL,
 "goodsPiasters" INTEGER NOT NULL,
 "openedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_return_case_shape CHECK (origin IN ('CANCELLATION','AFTER_DELIVERY') AND "goodsPiasters">=0 AND jsonb_typeof(items)='array'
  AND reason IN ('ORDER_CANCELLED','DAMAGED_ITEM','WRONG_ITEM','MISSING_ITEM','CHANGED_MIND')
  AND (origin<>'CANCELLATION' OR (reason='ORDER_CANCELLED' AND "cancellationId" IS NOT NULL AND "riderId" IS NOT NULL AND "riderUserId" IS NOT NULL))
  AND (origin<>'AFTER_DELIVERY' OR ("riderId" IS NULL AND "riderUserId" IS NULL))
  AND (reason<>'ORDER_CANCELLED' OR "cancellationId" IS NOT NULL) AND (reason='ORDER_CANCELLED' OR "policyVersion">=1))
);
CREATE INDEX "SandboxReturnCase_orderId_idx" ON "SandboxReturnCase"("orderId");
CREATE INDEX "SandboxReturnCase_regionId_occurredAt_id_idx" ON "SandboxReturnCase"("regionId","occurredAt",id);
CREATE INDEX "SandboxReturnCase_riderUserId_occurredAt_id_idx" ON "SandboxReturnCase"("riderUserId","occurredAt",id);
CREATE INDEX "SandboxReturnCase_branchId_occurredAt_id_idx" ON "SandboxReturnCase"("branchId","occurredAt",id);

CREATE TABLE "SandboxReturnEvent" (
 id TEXT NOT NULL PRIMARY KEY,
 "caseId" TEXT NOT NULL REFERENCES "SandboxReturnCase"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 version INTEGER NOT NULL,
 kind TEXT NOT NULL,
 state TEXT NOT NULL,
 reason TEXT,
 note TEXT,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorRole" TEXT NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),
 "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_return_event_shape CHECK (version>=1 AND (note IS NULL OR char_length(note) BETWEEN 1 AND 500)
  AND (kind NOT LIKE 'ADMIN\_%' OR note IS NOT NULL)
  AND CASE kind WHEN 'RIDER_REPORTED_PROBLEM' THEN COALESCE(reason IN ('GOODS_LOST','GOODS_DAMAGED','BRANCH_CLOSED','BRANCH_REFUSED'),false)
   WHEN 'MERCHANT_REFUSED' THEN COALESCE(reason IN ('GOODS_DAMAGED','GOODS_INCOMPLETE','NOT_RETURNABLE','CLAIM_NOT_SUPPORTED'),false)
   ELSE reason IS NULL END)
);
CREATE UNIQUE INDEX "SandboxReturnEvent_caseId_version_key" ON "SandboxReturnEvent"("caseId",version);

-- One pure state machine, shared by the write guard and by tests.
CREATE FUNCTION sandbox_return_next_state(origin text, case_reason text, state text, kind text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE
  WHEN kind='OPENED' THEN CASE WHEN state IS NULL THEN CASE origin WHEN 'CANCELLATION' THEN 'WITH_RIDER' WHEN 'AFTER_DELIVERY' THEN 'AWAITING_MERCHANT' END END
  WHEN kind='ADMIN_ESCALATED' AND state IN ('WITH_RIDER','AWAITING_MERCHANT','AWAITING_GOODS','REFUSED') THEN 'DISPUTED'
  WHEN kind='ADMIN_RESOLVED_RETURNED' AND state='DISPUTED' THEN 'CLOSED_RETURNED'
  WHEN kind='ADMIN_RESOLVED_NOT_RETURNED' AND state='DISPUTED' THEN 'CLOSED_NOT_RETURNED'
  WHEN origin='CANCELLATION' THEN CASE
   WHEN kind='RIDER_HANDED_BACK' AND state='WITH_RIDER' THEN 'AWAITING_MERCHANT'
   WHEN kind='RIDER_REPORTED_PROBLEM' AND state='WITH_RIDER' THEN 'DISPUTED'
   WHEN kind='MERCHANT_RECEIVED' AND state='AWAITING_MERCHANT' THEN 'CLOSED_RETURNED'
   WHEN kind='MERCHANT_REFUSED' AND state='AWAITING_MERCHANT' THEN 'DISPUTED'
   WHEN kind='ADMIN_RETRY_RETURN' AND state='DISPUTED' THEN 'WITH_RIDER' END
  WHEN origin='AFTER_DELIVERY' THEN CASE
   WHEN kind='MERCHANT_APPROVED' AND state='AWAITING_MERCHANT' THEN CASE WHEN case_reason='MISSING_ITEM' THEN 'CLOSED_ACCEPTED' ELSE 'AWAITING_GOODS' END
   WHEN kind='MERCHANT_REFUSED' AND state='AWAITING_MERCHANT' THEN 'REFUSED'
   WHEN kind='MERCHANT_RECEIVED' AND state='AWAITING_GOODS' THEN 'CLOSED_RETURNED'
   WHEN kind='CUSTOMER_DISPUTED' AND state IN ('REFUSED','AWAITING_GOODS') THEN 'DISPUTED'
   WHEN kind='CUSTOMER_WITHDREW' AND state IN ('AWAITING_MERCHANT','AWAITING_GOODS','REFUSED') THEN 'CLOSED_WITHDRAWN'
   WHEN kind='ADMIN_RESOLVED_ACCEPTED' AND state='DISPUTED' THEN 'CLOSED_ACCEPTED' END
 END;
$$;
CREATE FUNCTION sandbox_return_state(case_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT state FROM "SandboxReturnEvent" WHERE "caseId"=case_id ORDER BY version DESC LIMIT 1;
$$;
CREATE FUNCTION sandbox_return_vendor_status(state text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN state IN ('WITH_RIDER','AWAITING_MERCHANT') THEN 'RETURN_REQUESTED' WHEN state='DISPUTED' THEN 'DISPUTED'
  WHEN state='CLOSED_RETURNED' THEN 'RETURNED' WHEN state='CLOSED_NOT_RETURNED' THEN 'CANCELLED' END;
$$;
-- Goods of cancelled masters still physically with the original Rider.
CREATE FUNCTION sandbox_rider_held_returns(rider_id text) RETURNS TABLE(cases integer, weight bigint, volume bigint) LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT c.id)::int,COALESCE(sum(i.qty::bigint*COALESCE(i."weightGramsSnapshot",0)),0)::bigint,COALESCE(sum(i.qty::bigint*COALESCE(i."volumeCm3Snapshot",0)),0)::bigint
 FROM "SandboxReturnCase" c JOIN "OrderItem" i ON i."vendorOrderId"=c."vendorOrderId"
 WHERE c.origin='CANCELLATION' AND c."riderId"=rider_id AND sandbox_return_state(c.id)='WITH_RIDER';
$$;

CREATE FUNCTION sandbox_recovery_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Synthetic recovery history is append only' USING ERRCODE='P0001'; END; $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['SandboxReturnPolicy','SandboxCancellationRelease','SandboxReturnCase','SandboxReturnEvent'] LOOP
  EXECUTE format('CREATE TRIGGER sandbox_recovery_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sandbox_recovery_immutable()',t);
  EXECUTE format('CREATE TRIGGER sandbox_bulk_truncate_guard BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION sandbox_bulk_truncate_guard()',t);
  EXECUTE format('CREATE TRIGGER a_sandbox_delivery_target_scope BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_target_scope_guard()',t);
 END LOOP;
END $$;

CREATE FUNCTION sandbox_recovery_admin(actor_id text, actor_role text, region_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM "User" u WHERE u.id=actor_id AND u."isActive" AND u.role::text=actor_role
  AND (u.role='SUPER_ADMIN' OR (u.role='ADMIN' AND EXISTS(SELECT 1 FROM "RegionMembership" m WHERE m."userId"=u.id AND m."regionId"=region_id))));
$$;

CREATE FUNCTION sandbox_return_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW."createdAt"=transaction_timestamp();
 PERFORM id FROM "Region" WHERE id=NEW."regionId" FOR UPDATE;
 IF NEW.version<>1+COALESCE((SELECT max(version) FROM "SandboxReturnPolicy" WHERE "regionId"=NEW."regionId"),0)
 OR NOT EXISTS(SELECT 1 FROM "User" u WHERE u.id=NEW."createdById" AND sandbox_recovery_admin(u.id,u.role::text,NEW."regionId"))
 THEN RAISE EXCEPTION 'Next scoped return policy version required' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_return_policy_guard BEFORE INSERT ON "SandboxReturnPolicy" FOR EACH ROW EXECUTE FUNCTION sandbox_return_policy_guard();

CREATE FUNCTION sandbox_cancellation_release_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE master record; assigned record;
BEGIN
 NEW."occurredAt"=transaction_timestamp();NEW."createdTransactionId"=txid_current();
 SELECT * INTO master FROM "Order" WHERE id=NEW."orderId" FOR UPDATE;
 IF NOT FOUND OR NOT master."isSandbox" OR master.status::text<>'CANCELLATION_REQUESTED' OR master.version<>NEW."orderVersion"
  OR NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE id=NEW."cancellationId" AND "orderId"=master.id AND "activeOrderId"=master.id AND status::text='REQUESTED')
 THEN RAISE EXCEPTION 'Current whole-order cancellation required' USING ERRCODE='P0001'; END IF;
 IF NOT sandbox_recovery_admin(NEW."actorId",NEW."actorRole",master."regionId") THEN RAISE EXCEPTION 'Current regional administrator required' USING ERRCODE='P0001'; END IF;
 SELECT a.id,a."routeId",r.version,r.plan,r."isFrozen" INTO assigned FROM "DispatchAssignment" a JOIN "DispatchRoute" r ON r.id=a."routeId"
  WHERE a."orderId"=master.id AND a.active FOR UPDATE OF a,r;
 IF NEW."assignmentId" IS DISTINCT FROM assigned.id OR NEW."routeId" IS DISTINCT FROM assigned."routeId" OR NEW."routeVersion" IS DISTINCT FROM assigned.version
  OR NEW."routeBefore" IS DISTINCT FROM assigned.plan OR (assigned.id IS NOT NULL AND NOT assigned."isFrozen")
 THEN RAISE EXCEPTION 'Exact frozen route snapshot required' USING ERRCODE='P0001'; END IF;
 -- Siblings survive byte for byte and in the same order.
 IF assigned.id IS NOT NULL AND (NEW."routeAfter"->'stops') IS DISTINCT FROM (SELECT COALESCE(jsonb_agg(s.value ORDER BY s.position),'[]'::jsonb)
  FROM jsonb_array_elements(NEW."routeBefore"->'stops') WITH ORDINALITY s(value,position) WHERE s.value->>'orderId'<>master.id)
 THEN RAISE EXCEPTION 'Every sibling stop must be preserved in order' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_cancellation_release_guard BEFORE INSERT ON "SandboxCancellationRelease" FOR EACH ROW EXECUTE FUNCTION sandbox_cancellation_release_guard();

CREATE FUNCTION sandbox_return_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE child record; policy record; completed_at timestamptz; amount bigint; matched integer;
BEGIN
 NEW."occurredAt"=transaction_timestamp();NEW."createdTransactionId"=txid_current();
 PERFORM id FROM "Order" WHERE id=NEW."orderId" FOR UPDATE;
 SELECT v.*,o."customerId",o."regionId",o.status AS master_status,o."isSandbox",m.category INTO child
  FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId"
  WHERE v.id=NEW."vendorOrderId" AND v."orderId"=NEW."orderId";
 IF NOT FOUND OR NOT child."isSandbox" OR child."branchId"<>NEW."branchId" OR child."customerId"<>NEW."customerId" OR child."regionId"<>NEW."regionId"
 THEN RAISE EXCEPTION 'Exact branch return binding required' USING ERRCODE='P0001'; END IF;
 -- Server-owned item snapshots: distinct lines, never above the ordered quantity.
 SELECT count(*),COALESCE(sum((line->>'qty')::bigint*i."unitPricePiasters"),0) INTO matched,amount
  FROM jsonb_array_elements(NEW.items) line JOIN "OrderItem" i ON i.id=line->>'orderItemId' AND i."vendorOrderId"=child.id
  WHERE jsonb_typeof(line->'qty')='number' AND (line->>'qty')::numeric BETWEEN 1 AND i.qty AND trunc((line->>'qty')::numeric)=(line->>'qty')::numeric;
 IF matched=0 OR matched<>jsonb_array_length(NEW.items) OR matched<>(SELECT count(DISTINCT line->>'orderItemId') FROM jsonb_array_elements(NEW.items) line) OR amount<>NEW."goodsPiasters"
 THEN RAISE EXCEPTION 'Exact returned item lines required' USING ERRCODE='P0001'; END IF;
 IF NEW.reason='ORDER_CANCELLED' AND (amount<>child."itemTotalPiasters" OR NOT EXISTS(SELECT 1 FROM "User" u WHERE u.id=NEW."openedById" AND sandbox_recovery_admin(u.id,u.role::text,child."regionId"))
  OR NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE id=NEW."cancellationId" AND "orderId"=NEW."orderId" AND "activeOrderId"=NEW."orderId"))
 THEN RAISE EXCEPTION 'Whole-branch return by a regional administrator required' USING ERRCODE='P0001'; END IF;
 IF NEW.origin='CANCELLATION' THEN
  IF child.status::text<>'PICKED_UP' OR NOT EXISTS(SELECT 1 FROM "SandboxCancellationRelease" r WHERE r."orderId"=NEW."orderId" AND r."cancellationId"=NEW."cancellationId" AND r."createdTransactionId"=txid_current())
   OR NOT EXISTS(SELECT 1 FROM "SandboxCustodyEvent" e WHERE e."vendorOrderId"=child.id AND e.kind='RIDER_ACKNOWLEDGED' AND e."riderId"=NEW."riderId" AND e."riderUserId"=NEW."riderUserId")
  THEN RAISE EXCEPTION 'Goods held by the original Rider required' USING ERRCODE='P0001'; END IF;
 ELSE
  SELECT "occurredAt" INTO completed_at FROM "SandboxDeliveryCompletion" WHERE "orderId"=NEW."orderId";
  IF completed_at IS NULL OR child.status::text<>'DELIVERED' OR child.master_status::text<>'DELIVERED' OR child.category::text='PHARMACY'
  THEN RAISE EXCEPTION 'Completed synthetic delivery required' USING ERRCODE='P0001'; END IF;
  IF NEW.reason<>'ORDER_CANCELLED' THEN
   SELECT * INTO policy FROM "SandboxReturnPolicy" WHERE "regionId"=NEW."regionId" ORDER BY version DESC LIMIT 1;
   IF NOT FOUND OR policy.version<>NEW."policyVersion" OR transaction_timestamp()>completed_at+make_interval(hours=>policy."windowHours")
    OR (NEW.reason='CHANGED_MIND' AND NOT child.category::text=ANY(policy."changedMindCategories"))
    OR NEW."openedById"<>child."customerId" OR NEW."cancellationId" IS NOT NULL
   THEN RAISE EXCEPTION 'Return is outside the current region policy' USING ERRCODE='P0001'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_return_case_guard BEFORE INSERT ON "SandboxReturnCase" FOR EACH ROW EXECUTE FUNCTION sandbox_return_case_guard();

CREATE FUNCTION sandbox_return_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target record; last_version integer; last_state text;
BEGIN
 NEW."occurredAt"=transaction_timestamp();NEW."createdTransactionId"=txid_current();
 PERFORM o.id FROM "SandboxReturnCase" c JOIN "Order" o ON o.id=c."orderId" WHERE c.id=NEW."caseId" FOR UPDATE OF o;
 SELECT * INTO target FROM "SandboxReturnCase" WHERE id=NEW."caseId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Return case required' USING ERRCODE='P0001'; END IF;
 SELECT version,state INTO last_version,last_state FROM "SandboxReturnEvent" WHERE "caseId"=NEW."caseId" ORDER BY version DESC LIMIT 1;
 IF NEW.version<>COALESCE(last_version,0)+1 OR NEW.state IS DISTINCT FROM sandbox_return_next_state(target.origin,target.reason,last_state,NEW.kind)
 THEN RAISE EXCEPTION 'Return case changed or step not allowed' USING ERRCODE='P0001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM "User" u WHERE u.id=NEW."actorId" AND u."isActive" AND u.role::text=NEW."actorRole" AND (
  (NEW.kind='OPENED' AND u.id=target."openedById" AND target."createdTransactionId"=txid_current())
  OR (NEW.kind LIKE 'RIDER\_%' AND u.role='RIDER' AND u.id=target."riderUserId")
  OR (NEW.kind LIKE 'MERCHANT\_%' AND u.role='MERCHANT' AND EXISTS(SELECT 1 FROM "BranchMembership" m WHERE m."userId"=u.id AND m."branchId"=target."branchId"))
  OR (NEW.kind LIKE 'CUSTOMER\_%' AND u.role='CUSTOMER' AND u.id=target."customerId")
  OR (NEW.kind LIKE 'ADMIN\_%' AND sandbox_recovery_admin(u.id,u.role::text,target."regionId"))))
 THEN RAISE EXCEPTION 'Current authorized return participant required' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_return_event_guard BEFORE INSERT ON "SandboxReturnEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_return_event_guard();

CREATE FUNCTION sandbox_return_event_effects() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target record;
BEGIN
 SELECT * INTO target FROM "SandboxReturnCase" WHERE id=NEW."caseId";
 -- Only undelivered goods change their branch status. Delivered history stays.
 IF target.origin='CANCELLATION' THEN
  UPDATE "VendorOrder" SET status=sandbox_return_vendor_status(NEW.state)::"VendorOrderStatus",version=version+1
  WHERE id=target."vendorOrderId" AND status::text<>sandbox_return_vendor_status(NEW.state);
 END IF;
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('return:'||NEW.id,NEW."actorId",'SANDBOX_RETURN_'||NEW.kind,'SandboxReturnCase',NEW."caseId",
  jsonb_build_object('orderId',target."orderId",'vendorOrderId',target."vendorOrderId",'version',NEW.version,'state',NEW.state,'reason',NEW.reason,'financialMovement',false));
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_return_event_effects AFTER INSERT ON "SandboxReturnEvent" FOR EACH ROW EXECUTE FUNCTION sandbox_return_event_effects();
CREATE FUNCTION sandbox_cancellation_release_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('release:'||NEW.id,NEW."actorId",'SANDBOX_CANCELLATION_RELEASED','Order',NEW."orderId",
  jsonb_build_object('cancellationId',NEW."cancellationId",'routeId',NEW."routeId",'routeVersion',NEW."routeVersion",'financialMovement',false));
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_cancellation_release_audit AFTER INSERT ON "SandboxCancellationRelease" FOR EACH ROW EXECUTE FUNCTION sandbox_cancellation_release_audit();
-- A case without its opening event would have no state at all.
CREATE FUNCTION sandbox_return_case_opened() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxReturnEvent" WHERE "caseId"=NEW.id AND version=1) THEN RAISE EXCEPTION 'Return case opening event required' USING ERRCODE='P0001'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_return_case_opened AFTER INSERT ON "SandboxReturnCase" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_return_case_opened();

-- Cancelled is a terminal master state: collected goods must all be accounted for.
CREATE FUNCTION sandbox_cancelled_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status::text='CANCELLED' AND NEW.status::text<>'CANCELLED' AND EXISTS(SELECT 1 FROM "SandboxCancellationRelease" WHERE "orderId"=OLD.id)
 THEN RAISE EXCEPTION 'Released cancelled master cannot reopen' USING ERRCODE='P0001'; END IF;
 IF NEW.status::text='CANCELLED' AND OLD.status::text<>'CANCELLED' AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "orderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED')
  AND (NOT EXISTS(SELECT 1 FROM "SandboxCancellationRelease" WHERE "orderId"=OLD.id)
   OR EXISTS(SELECT 1 FROM "SandboxCustodyEvent" e LEFT JOIN "SandboxReturnCase" c ON c."vendorOrderId"=e."vendorOrderId"
    WHERE e."orderId"=OLD.id AND e.kind='RIDER_ACKNOWLEDGED' AND (c.id IS NULL OR sandbox_return_state(c.id) NOT LIKE 'CLOSED\_%')))
 THEN RAISE EXCEPTION 'Every collected branch return must close first' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER a_sandbox_cancelled_order_guard BEFORE UPDATE OF status ON "Order" FOR EACH ROW EXECUTE FUNCTION sandbox_cancelled_order_guard();

-- Existing guards extended, never relaxed: a collected branch or assignment can
-- leave its recorded state only through this audited workflow.
CREATE OR REPLACE FUNCTION sandbox_ack_vendor_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status::text='DELIVERED' AND OLD.status::text<>'DELIVERED' THEN
  IF OLD.status::text<>'PICKED_UP' OR NEW.version<>OLD.version+1 OR NOT EXISTS(
   SELECT 1 FROM "SandboxDeliveryCompletion" c WHERE c."orderId"=OLD."orderId" AND c."createdTransactionId"=txid_current() AND c."vendorOrderIds" ? OLD.id)
  THEN RAISE EXCEPTION 'Delivered vendor state requires current audited synthetic completion'; END IF;
 ELSIF OLD.status::text='DELIVERED' AND NEW.status::text<>'DELIVERED' THEN RAISE EXCEPTION 'Completed vendor history requires audited resolution';
 END IF;
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED') THEN
  IF NEW.version<OLD.version THEN RAISE EXCEPTION 'Acknowledged pickup history requires audited resolution'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status::text<>'DELIVERED' AND NOT (OLD.status::text='READY' AND NEW.status::text='PICKED_UP')
   AND (NEW.version<>OLD.version+1 OR NOT EXISTS(SELECT 1 FROM "SandboxReturnCase" c JOIN "SandboxReturnEvent" e ON e."caseId"=c.id
    WHERE c."vendorOrderId"=OLD.id AND c.origin='CANCELLATION' AND e."createdTransactionId"=txid_current()
    AND e.version=(SELECT max(version) FROM "SandboxReturnEvent" WHERE "caseId"=c.id) AND sandbox_return_vendor_status(e.state)=NEW.status::text))
  THEN RAISE EXCEPTION 'Acknowledged pickup history requires audited resolution'; END IF;
 END IF;
 RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION sandbox_custody_assignment_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_ids text[];route_ids text[];rider_id text;
BEGIN
 IF TG_OP='INSERT' THEN order_ids=ARRAY[NEW."orderId"];route_ids=ARRAY[NEW."routeId"];
 ELSIF TG_OP='DELETE' THEN order_ids=ARRAY[OLD."orderId"];route_ids=ARRAY[OLD."routeId"];
 ELSE order_ids=ARRAY[OLD."orderId",NEW."orderId"];route_ids=ARRAY[OLD."routeId",NEW."routeId"]; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "routeId"=ANY(route_ids)) THEN
  PERFORM id FROM "Order" WHERE id=ANY(order_ids) ORDER BY id FOR UPDATE;
  FOR rider_id IN SELECT DISTINCT r."riderId" FROM "DispatchRoute" r WHERE r.id=ANY(route_ids) AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "routeId"=r.id) ORDER BY r."riderId" LOOP
   UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=rider_id;
  END LOOP;
  IF TG_OP='INSERT' AND NOT EXISTS(SELECT 1 FROM "DispatchRoute" r,jsonb_array_elements(r.plan->'stops') s WHERE r.id=NEW."routeId" AND s->>'orderId'=NEW."orderId" AND s->>'kind'='DROPOFF') THEN RAISE EXCEPTION 'Declared route additions require a complete accepted plan'; END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.active AND NOT NEW.active AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "assignmentId"=OLD.id AND kind='RIDER_ACKNOWLEDGED')
   AND NOT EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" WHERE "assignmentId"=OLD.id AND "orderId"=OLD."orderId" AND "routeId"=OLD."routeId" AND "createdTransactionId"=txid_current())
   AND NOT (EXISTS(SELECT 1 FROM "SandboxCancellationRelease" WHERE "assignmentId"=OLD.id AND "orderId"=OLD."orderId" AND "routeId"=OLD."routeId" AND "createdTransactionId"=txid_current())
    AND NOT EXISTS(SELECT 1 FROM "SandboxCustodyEvent" e WHERE e."assignmentId"=OLD.id AND e.kind='RIDER_ACKNOWLEDGED'
     AND NOT EXISTS(SELECT 1 FROM "SandboxReturnCase" c WHERE c."vendorOrderId"=e."vendorOrderId" AND c.origin='CANCELLATION' AND c."createdTransactionId"=txid_current())))
  THEN RAISE EXCEPTION 'Acknowledged goods require audited assignment closure'; END IF;
  IF NOT OLD.active AND NEW.active AND EXISTS(SELECT 1 FROM "SandboxCancellationRelease" WHERE "assignmentId"=OLD.id) THEN RAISE EXCEPTION 'Released assignment cannot reactivate'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION sandbox_pickup_route_shape(route_id text, route_plan jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE ctx record; o record; v record; stop jsonb; cargo jsonb='{}'; totals jsonb='{}'; item_weight bigint; item_volume bigint;
 weight bigint=0; volume bigint=0; carried_weight bigint=0; carried_volume bigint=0; weight_cap bigint; volume_cap bigint;
 all_classes text[]; seen_keys text[]='{}'; seen_pickups text[]='{}'; seen_drops text[]='{}'; oid text; vid text; key text; unpicked bigint;
BEGIN
 IF NOT sandbox_custody_owned_schema() THEN RAISE EXCEPTION 'Owned synthetic pickup context required'; END IF;
 SELECT r.*,p.version AS policy_version,p."maxWeightGrams" AS policy_weight,p."maxVolumeCm3" AS policy_volume,
 p."maxReadyWaitSeconds" AS wait_limit,p."cargoClasses" AS policy_classes,p."incompatibleCargoPairs" AS incompatible
 INTO ctx FROM "DispatchRoute" rt JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" u ON u.id=r."userId"
 JOIN "VehiclePolicy" p ON p."regionId"=r."regionId" AND p."vehicleType"=r."vehicleType"
 WHERE rt.id=route_id AND NOT rt."isFrozen" AND u.role='RIDER' AND u."isActive" AND r.status IN ('ACTIVE','INACTIVE');
 IF NOT FOUND OR ctx."capacityWeightGrams" IS NULL OR ctx."capacityVolumeCm3" IS NULL THEN RAISE EXCEPTION 'Current accepted Rider policy required'; END IF;
 weight_cap=LEAST(ctx."capacityWeightGrams",ctx.policy_weight);volume_cap=LEAST(ctx."capacityVolumeCm3",ctx.policy_volume);
 IF weight_cap<=0 OR volume_cap<=0 OR jsonb_typeof(route_plan->'stops') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Complete pickup route required'; END IF;
 -- An empty route is legal only as the exact terminal plan of recorded
 -- independent synthetic completion with no remaining active assignment.
 IF jsonb_array_length(route_plan->'stops')=0 THEN
  IF EXISTS(SELECT 1 FROM "DispatchAssignment" WHERE "routeId"=route_id AND active)
   OR NOT (EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" c JOIN "DispatchRoute" rt ON rt.id=c."routeId"
    WHERE c."routeId"=route_id AND c."routeAfter"=route_plan AND rt.version=c."routeVersion"+1)
    OR EXISTS(SELECT 1 FROM "SandboxCancellationRelease" c JOIN "DispatchRoute" rt ON rt.id=c."routeId"
    WHERE c."routeId"=route_id AND c."routeAfter"=route_plan AND rt.version=c."routeVersion"+1))
  THEN RAISE EXCEPTION 'Empty route requires recorded terminal completion or audited cancellation release'; END IF;
  RETURN jsonb_build_object('vendors','{}'::jsonb,'carriedWeight',0,'carriedVolume',0,'weightCap',weight_cap,'volumeCap',volume_cap,
   'waitCap',ctx.wait_limit,'policyVersion',ctx.policy_version,'riderOperationVersion',ctx."operationVersion");
 END IF;
 FOR o IN SELECT master.*,q."isMock",q."customerId" AS quote_customer,q."regionId" AS quote_region,a."acceptedAt"
  FROM "DispatchAssignment" a JOIN "Order" master ON master.id=a."orderId" JOIN "DeliveryQuote" q ON q.id=master."quoteId"
  WHERE a."routeId"=route_id AND a.active ORDER BY master.id LOOP
  IF NOT o."isSandbox" OR NOT o."isMock" OR o.currency<>'EGP' OR o."regionId"<>ctx."regionId" OR o.quote_region<>o."regionId" OR o.quote_customer<>o."customerId"
   OR o."chosenVehicleType"<>ctx."vehicleType" OR o."locationConsentAt" IS NULL OR o."deliveryBy" IS NULL
   OR o.status NOT IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY')
   OR NOT EXISTS(SELECT 1 FROM "Region" WHERE id=o."regionId" AND "isActive")
   OR EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
   OR NOT EXISTS(SELECT 1 FROM "DispatchJob" j JOIN "DispatchEvent" e ON e."jobId"=j.id WHERE j."orderId"=o.id
    AND e.action='RIDER_ACCEPTED_ASSIGNMENT' AND e."actorId"=ctx."userId" AND e.detail->>'routeId'=route_id
    AND e.detail->>'riderId'=ctx.id AND e."createdAt">=o."acceptedAt")
  THEN RAISE EXCEPTION 'Complete current accepted synthetic masters required'; END IF;
  totals=jsonb_set(totals,ARRAY[o.id],jsonb_build_object('weight',0,'volume',0,'unpicked',0,'count',0,'status',o.status,'deadline',(extract(epoch FROM o."deliveryBy")*1000)::bigint));
 END LOOP;
 IF totals='{}' THEN RAISE EXCEPTION 'Active pickup masters required'; END IF;
 FOR v IN SELECT child.*,b."regionId" AS branch_region,b."isActive" AS branch_active,b.latitude,b.longitude,
  merchant."isActive" AS vendor_active,merchant.category,batch_master."regionId" AS order_region,q.snapshot
  FROM "DispatchAssignment" a JOIN "Order" batch_master ON batch_master.id=a."orderId" JOIN "VendorOrder" child ON child."orderId"=batch_master.id
  JOIN "VendorBranch" b ON b.id=child."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId" JOIN "DeliveryQuote" q ON q.id=batch_master."quoteId"
  WHERE a."routeId"=route_id AND a.active ORDER BY child.id LOOP
  IF NOT totals ? v."orderId" OR v.status NOT IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP') OR v.branch_region<>v.order_region
   OR (v.status<>'PICKED_UP' AND (NOT v.branch_active OR NOT v.vendor_active OR v.category='PHARMACY'))
   OR NOT EXISTS(SELECT 1 FROM "OrderItem" WHERE "vendorOrderId"=v.id)
   OR EXISTS(SELECT 1 FROM "OrderItem" i WHERE i."vendorOrderId"=v.id AND (i.qty<=0 OR i."weightGramsSnapshot" IS NULL OR i."weightGramsSnapshot"<=0
    OR i."volumeCm3Snapshot" IS NULL OR i."volumeCm3Snapshot"<=0 OR i."cargoClassSnapshot" IS NULL
    OR NOT i."cargoClassSnapshot"=ANY(ctx."cargoClasses") OR NOT i."cargoClassSnapshot"=ANY(ctx.policy_classes)))
  THEN RAISE EXCEPTION 'Complete known eligible vendor cargo required'; END IF;
  SELECT sum(qty::bigint*"weightGramsSnapshot"::bigint),sum(qty::bigint*"volumeCm3Snapshot"::bigint) INTO item_weight,item_volume FROM "OrderItem" WHERE "vendorOrderId"=v.id;
  IF item_weight>2147483647 OR item_volume>2147483647 THEN RAISE EXCEPTION 'Vendor cargo overflow'; END IF;
  cargo=jsonb_set(cargo,ARRAY[v.id],jsonb_build_object('orderId',v."orderId",'status',v.status,'weight',item_weight,'volume',item_volume,'lat',v.latitude,'lng',v.longitude,'branchId',v."branchId"));
  oid=v."orderId";
  totals=jsonb_set(totals,ARRAY[oid,'weight'],to_jsonb((totals->oid->>'weight')::bigint+item_weight));
  totals=jsonb_set(totals,ARRAY[oid,'volume'],to_jsonb((totals->oid->>'volume')::bigint+item_volume));
  totals=jsonb_set(totals,ARRAY[oid,'count'],to_jsonb((totals->oid->>'count')::bigint+1));
  IF v.status='PICKED_UP' THEN weight=weight+item_weight;volume=volume+item_volume;
  ELSE totals=jsonb_set(totals,ARRAY[oid,'unpicked'],to_jsonb((totals->oid->>'unpicked')::bigint+1)); END IF;
 END LOOP;
 FOR oid IN SELECT jsonb_object_keys(totals) LOOP
  IF (totals->oid->>'count')::bigint=0 OR (totals->oid->>'weight')::numeric>2147483647 OR (totals->oid->>'volume')::numeric>2147483647
   OR (totals->oid->>'status'='OUT_FOR_DELIVERY' AND (totals->oid->>'unpicked')::bigint<>0)
   OR (totals->oid->>'status' IN ('PENDING_CONFIRMATION','CONFIRMED') AND totals->oid->'unpicked' IS DISTINCT FROM totals->oid->'count')
  THEN RAISE EXCEPTION 'Parent phase and complete cargo must agree'; END IF;
 END LOOP;
 SELECT array_agg(DISTINCT i."cargoClassSnapshot") INTO all_classes FROM "DispatchAssignment" a JOIN "VendorOrder" cargo_vendor ON cargo_vendor."orderId"=a."orderId" JOIN "OrderItem" i ON i."vendorOrderId"=cargo_vendor.id WHERE a."routeId"=route_id AND a.active;
 IF EXISTS(SELECT 1 FROM unnest(ctx.incompatible) pair WHERE split_part(pair,':',1)=ANY(all_classes) AND split_part(pair,':',2)=ANY(all_classes)) THEN RAISE EXCEPTION 'Incompatible accepted cargo'; END IF;
 carried_weight=weight;carried_volume=volume;
 IF weight>weight_cap OR volume>volume_cap THEN RAISE EXCEPTION 'Already carried cargo exceeds current capacity'; END IF;
 FOR stop IN SELECT value FROM jsonb_array_elements(route_plan->'stops') LOOP
  key=stop->>'key';oid=stop->>'orderId';vid=stop->>'vendorOrderId';
  IF jsonb_typeof(stop) IS DISTINCT FROM 'object' OR key IS NULL OR btrim(key)<>key OR char_length(key) NOT BETWEEN 1 AND 128
   OR key=ANY(seen_keys) OR oid IS NULL OR NOT totals ? oid OR jsonb_typeof(stop->'lat') IS DISTINCT FROM 'number' OR jsonb_typeof(stop->'lng') IS DISTINCT FROM 'number'
   OR abs((stop->>'lat')::numeric)>90 OR abs((stop->>'lng')::numeric)>180 THEN RAISE EXCEPTION 'Unique scoped quoted pickup points required'; END IF;
  seen_keys=array_append(seen_keys,key);
  PERFORM sandbox_pickup_integer(stop->'readyAt',8640000000000000);
  IF sandbox_pickup_integer(stop->'deadline',8640000000000000)<>(totals->oid->>'deadline')::bigint OR (stop->>'readyAt')::numeric>(stop->>'deadline')::numeric THEN RAISE EXCEPTION 'Immutable master deadline required'; END IF;
  item_weight=sandbox_pickup_integer(stop->'weightGrams');item_volume=sandbox_pickup_integer(stop->'volumeCm3');
  IF item_weight<=0 OR item_volume<=0 THEN RAISE EXCEPTION 'Positive known stop cargo required'; END IF;
  IF stop->>'kind'='PICKUP' THEN
   IF vid IS NULL OR NOT cargo ? vid OR cargo->vid->>'orderId'<>oid OR cargo->vid->>'status'='PICKED_UP' OR key<>vid
    OR vid=ANY(seen_pickups) OR oid=ANY(seen_drops) OR item_weight<>(cargo->vid->>'weight')::bigint OR item_volume<>(cargo->vid->>'volume')::bigint
    OR (stop->>'lat')::numeric<>(cargo->vid->>'lat')::numeric OR (stop->>'lng')::numeric<>(cargo->vid->>'lng')::numeric
    OR NOT EXISTS(SELECT 1 FROM "Order" quoted_master JOIN "DeliveryQuote" q ON q.id=quoted_master."quoteId",jsonb_array_elements(q.snapshot->'plan'->'stops') s
     WHERE quoted_master.id=oid AND s->>'kind'='PICKUP' AND s->>'key'=cargo->vid->>'branchId' AND s->'lat'=stop->'lat' AND s->'lng'=stop->'lng')
   THEN RAISE EXCEPTION 'Exact outstanding quoted vendor pickup required'; END IF;
   seen_pickups=array_append(seen_pickups,vid);weight=weight+item_weight;volume=volume+item_volume;
   totals=jsonb_set(totals,ARRAY[oid,'unpicked'],to_jsonb((totals->oid->>'unpicked')::bigint-1));
  ELSIF stop->>'kind'='DROPOFF' THEN
   IF stop ? 'vendorOrderId' OR key<>oid OR oid=ANY(seen_drops) OR (totals->oid->>'unpicked')::bigint<>0
    OR item_weight<>(totals->oid->>'weight')::bigint OR item_volume<>(totals->oid->>'volume')::bigint
    OR NOT EXISTS(SELECT 1 FROM "Order" WHERE id=oid AND (stop->>'lat')::numeric="destinationLat" AND (stop->>'lng')::numeric="destinationLng")
   THEN RAISE EXCEPTION 'Complete ordered master dropoff required'; END IF;
   seen_drops=array_append(seen_drops,oid);weight=weight-item_weight;volume=volume-item_volume;
  ELSE RAISE EXCEPTION 'Known pickup route kind required'; END IF;
  IF weight<0 OR volume<0 OR weight>weight_cap OR volume>volume_cap THEN RAISE EXCEPTION 'Ordered route cargo exceeds current capacity'; END IF;
 END LOOP;
 IF cardinality(seen_drops)<>(SELECT count(*) FROM jsonb_object_keys(totals)) OR weight<>0 OR volume<>0
  OR EXISTS(SELECT 1 FROM jsonb_each(cargo) c WHERE c.value->>'status'<>'PICKED_UP' AND NOT c.key=ANY(seen_pickups)) THEN RAISE EXCEPTION 'Every accepted master/vendor stop must remain represented'; END IF;
 RETURN jsonb_build_object('vendors',cargo,'carriedWeight',carried_weight,'carriedVolume',carried_volume,'weightCap',weight_cap,'volumeCap',volume_cap,
  'waitCap',ctx.wait_limit,'policyVersion',ctx.policy_version,'riderOperationVersion',ctx."operationVersion");
END; $$;

-- Unfreezes only a route whose every remaining master, stop, capacity and Rider
-- fact still passes the existing complete-route check, counting returned goods
-- that are still on the vehicle. Otherwise the route stays frozen for review.
CREATE FUNCTION sandbox_try_resume_route(route_id text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE rt record; held record; facts jsonb; stop jsonb; weight bigint; volume bigint;
BEGIN
 SELECT * INTO rt FROM "DispatchRoute" WHERE id=route_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT rt."isFrozen" THEN RETURN true; END IF;
 BEGIN
  UPDATE "DispatchRoute" SET "isFrozen"=false,"updatedAt"=transaction_timestamp() WHERE id=route_id;
  facts=sandbox_pickup_route_shape(route_id,rt.plan);
  SELECT * INTO held FROM sandbox_rider_held_returns(rt."riderId");
  weight=(facts->>'carriedWeight')::bigint+held.weight;volume=(facts->>'carriedVolume')::bigint+held.volume;
  IF weight>(facts->>'weightCap')::bigint OR volume>(facts->>'volumeCap')::bigint THEN RAISE EXCEPTION 'Returned goods still fill the vehicle' USING ERRCODE='P0001'; END IF;
  FOR stop IN SELECT s.value FROM jsonb_array_elements(rt.plan->'stops') WITH ORDINALITY s(value,position) ORDER BY s.position LOOP
   IF stop->>'kind'='PICKUP' THEN weight=weight+(stop->>'weightGrams')::bigint;volume=volume+(stop->>'volumeCm3')::bigint;
   ELSE weight=weight-(stop->>'weightGrams')::bigint;volume=volume-(stop->>'volumeCm3')::bigint; END IF;
   IF weight>(facts->>'weightCap')::bigint OR volume>(facts->>'volumeCap')::bigint THEN RAISE EXCEPTION 'Returned goods still fill the vehicle' USING ERRCODE='P0001'; END IF;
  END LOOP;
  RETURN true;
 EXCEPTION WHEN raise_exception THEN RETURN false;
 END;
END; $$;
COMMIT;
