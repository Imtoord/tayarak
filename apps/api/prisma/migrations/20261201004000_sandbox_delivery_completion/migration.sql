-- Synthetic operational completion only after both independent statements.
-- Existing1-38 are untouched; no payment/refund/fee/commission posting.
BEGIN;
ALTER TYPE "VendorOrderStatus" ADD VALUE 'DELIVERED' AFTER 'PICKED_UP';
ALTER TYPE "DispatchJobState" ADD VALUE 'COMPLETED' AFTER 'ASSIGNED';
CREATE TABLE "SandboxDeliveryCompletion" (
 id TEXT NOT NULL PRIMARY KEY,"protocolVersion" INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL,kind TEXT NOT NULL,
 "acknowledgementId" TEXT NOT NULL UNIQUE REFERENCES "SandboxDeliveryAcknowledgement"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "orderId" TEXT NOT NULL UNIQUE REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderId" TEXT NOT NULL REFERENCES "Rider"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "riderUserId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "assignmentId" TEXT NOT NULL UNIQUE REFERENCES "DispatchAssignment"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "assignmentAcceptedAt" TIMESTAMPTZ(3) NOT NULL,"routeId" TEXT NOT NULL REFERENCES "DispatchRoute"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,"actorRole" TEXT NOT NULL,
 "orderVersion" INTEGER NOT NULL,"routeVersion" INTEGER NOT NULL,"riderOperationVersion" INTEGER NOT NULL,"policyVersion" INTEGER NOT NULL,
 "vendorOrderIds" JSONB NOT NULL,"carriedWeightAfter" INTEGER NOT NULL,"carriedVolumeAfter" INTEGER NOT NULL,
 "routeBefore" JSONB NOT NULL,"routeAfter" JSONB NOT NULL,"roadMatrix" JSONB NOT NULL,"routeProjectedAt" TIMESTAMPTZ(3) NOT NULL,
 "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT transaction_timestamp(),"createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
 CONSTRAINT sandbox_delivery_completion_shape CHECK (char_length(id) BETWEEN 1 AND 128 AND btrim(id)=id AND "protocolVersion"=1 AND version=1
 AND kind='SYNTHETIC_DELIVERY_COMPLETED' AND "actorRole"='CUSTOMER' AND "orderVersion">=0 AND "routeVersion">=0
 AND "riderOperationVersion">=0 AND "policyVersion">=1 AND "carriedWeightAfter">=0 AND "carriedVolumeAfter">=0 AND jsonb_typeof("vendorOrderIds")='array')
);
CREATE UNIQUE INDEX "SandboxDeliveryCompletion_routeId_routeVersion_key" ON "SandboxDeliveryCompletion"("routeId","routeVersion");
CREATE INDEX "SandboxDeliveryCompletion_riderId_occurredAt_id_idx" ON "SandboxDeliveryCompletion"("riderId","occurredAt",id);
CREATE FUNCTION sandbox_delivery_completion_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Synthetic delivery completion history is append only'; END; $$;
CREATE TRIGGER sandbox_delivery_completion_immutable BEFORE UPDATE OR DELETE ON "SandboxDeliveryCompletion" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_completion_immutable();
CREATE TRIGGER sandbox_bulk_truncate_guard BEFORE TRUNCATE ON "SandboxDeliveryCompletion" FOR EACH STATEMENT EXECUTE FUNCTION sandbox_bulk_truncate_guard();
CREATE TRIGGER a_sandbox_delivery_target_scope BEFORE INSERT ON "SandboxDeliveryCompletion" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_target_scope_guard();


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
   OR NOT EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" c JOIN "DispatchRoute" rt ON rt.id=c."routeId"
    WHERE c."routeId"=route_id AND c."routeAfter"=route_plan AND rt.version=c."routeVersion"+1)
  THEN RAISE EXCEPTION 'Empty route requires recorded terminal synthetic completion'; END IF;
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

CREATE FUNCTION sandbox_delivery_progress_validate(e "SandboxDeliveryCompletion") RETURNS void LANGUAGE plpgsql AS $$
DECLARE facts jsonb; old_stops jsonb; remaining jsonb='[]'; arrivals jsonb='{}'; matrix jsonb; stop jsonb; expected jsonb;
 n integer;i integer;j integer; key text; vid text; value bigint; travel bigint; wait_seconds bigint; meters bigint=0; seconds bigint=0;
 projected_ms bigint; current_ms bigint; matrix_ms bigint; ready_ms bigint; arrival_ms bigint;
BEGIN
 IF NOT sandbox_custody_owned_schema() OR e."routeProjectedAt" IS NULL OR e."routeAfter" IS NULL OR e."roadMatrix" IS NULL OR e."policyVersion" IS NULL OR e."riderOperationVersion" IS NULL THEN RAISE EXCEPTION 'Complete owned pickup progress required'; END IF;
 projected_ms=(extract(epoch FROM e."routeProjectedAt")*1000)::bigint;current_ms=(extract(epoch FROM transaction_timestamp())*1000)::bigint;
 IF projected_ms>current_ms OR current_ms-projected_ms>15000 THEN RAISE EXCEPTION 'Fresh server pickup projection required'; END IF;
 facts=sandbox_pickup_route_shape(e."routeId",e."routeBefore");
 IF e."policyVersion"<>(facts->>'policyVersion')::int OR e."riderOperationVersion"<>(facts->>'riderOperationVersion')::int THEN RAISE EXCEPTION 'Current pickup policy/Rider version required'; END IF;
 old_stops=e."routeBefore"->'stops';n=jsonb_array_length(old_stops);
 IF n<1 OR old_stops->0->>'kind'<>'DROPOFF' OR old_stops->0->>'orderId'<>e."orderId"
  OR sandbox_pickup_integer(old_stops->0->'readyAt',8640000000000000)>projected_ms
  OR sandbox_pickup_integer(old_stops->0->'deadline',8640000000000000)<projected_ms
 THEN RAISE EXCEPTION 'Exact next complete master dropoff required'; END IF;
 IF e."carriedWeightAfter"<>(facts->>'carriedWeight')::bigint-(SELECT COALESCE(sum((cargo.value->>'weight')::bigint),0) FROM jsonb_each(facts->'vendors') cargo WHERE cargo.value->>'orderId'=e."orderId")
 OR e."carriedVolumeAfter"<>(facts->>'carriedVolume')::bigint-(SELECT COALESCE(sum((cargo.value->>'volume')::bigint),0) FROM jsonb_each(facts->'vendors') cargo WHERE cargo.value->>'orderId'=e."orderId")
 THEN RAISE EXCEPTION 'Exact remaining carried cargo required'; END IF;
 IF jsonb_typeof(e."roadMatrix") IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(e."roadMatrix"))<>6
  OR e."roadMatrix"->'provider' IS DISTINCT FROM e."routeBefore"->'road'->'provider'
  OR e."roadMatrix"->'profile' IS DISTINCT FROM e."routeBefore"->'road'->'profile'
  OR e."roadMatrix"->'isMock' IS DISTINCT FROM 'true'::jsonb OR e."routeBefore"->'road'->'isMock' IS DISTINCT FROM 'true'::jsonb
  OR jsonb_typeof(e."roadMatrix"->'provider') IS DISTINCT FROM 'string' OR jsonb_typeof(e."roadMatrix"->'profile') IS DISTINCT FROM 'string'
  OR char_length(e."roadMatrix"->>'provider') NOT BETWEEN 1 AND 128 OR btrim(e."roadMatrix"->>'provider')<>e."roadMatrix"->>'provider'
  OR char_length(e."roadMatrix"->>'profile') NOT BETWEEN 1 AND 128 OR btrim(e."roadMatrix"->>'profile')<>e."roadMatrix"->>'profile'
 THEN RAISE EXCEPTION 'Matching synthetic road provider/profile required'; END IF;
 matrix_ms=sandbox_pickup_integer(e."roadMatrix"->'obtainedAt',8640000000000000);
 IF matrix_ms>projected_ms+1000 OR projected_ms-matrix_ms>15000 OR matrix_ms>current_ms+1000 OR current_ms-matrix_ms>15000 THEN RAISE EXCEPTION 'Fresh ordered road matrix required'; END IF;
 FOREACH key IN ARRAY ARRAY['meters','seconds'] LOOP
  matrix=e."roadMatrix"->key;
  IF jsonb_typeof(matrix) IS DISTINCT FROM 'array' OR jsonb_array_length(matrix)<>n THEN RAISE EXCEPTION 'Complete pickup road matrix required'; END IF;
  FOR i IN 0..n-1 LOOP
   IF jsonb_typeof(matrix->i) IS DISTINCT FROM 'array' OR jsonb_array_length(matrix->i)<>n THEN RAISE EXCEPTION 'Complete pickup road matrix row required'; END IF;
   FOR j IN 0..n-1 LOOP
    value=sandbox_pickup_integer(matrix->i->j);
    IF (i=j AND value<>0) OR (i<>j AND value=0 AND ((old_stops->i->'lat') IS DISTINCT FROM (old_stops->j->'lat') OR (old_stops->i->'lng') IS DISTINCT FROM (old_stops->j->'lng'))) THEN RAISE EXCEPTION 'Reliable ordered road legs required'; END IF;
   END LOOP;
  END LOOP;
 END LOOP;
 FOR i IN 1..n-1 LOOP
  stop=old_stops->i;vid=stop->>'vendorOrderId';ready_ms=sandbox_pickup_integer(stop->'readyAt',8640000000000000);
  IF stop->>'kind'='PICKUP' AND facts->'vendors'->vid->>'status'='READY' THEN ready_ms=LEAST(ready_ms,projected_ms); END IF;
  expected=jsonb_build_object('key',stop->'key','orderId',stop->'orderId','kind',stop->'kind','lat',stop->'lat','lng',stop->'lng',
   'weightGrams',stop->'weightGrams','volumeCm3',stop->'volumeCm3','readyAt',ready_ms,'deadline',stop->'deadline');
  IF stop->>'kind'='PICKUP' THEN expected=expected||jsonb_build_object('vendorOrderId',vid); END IF;
  remaining=remaining||jsonb_build_array(expected);
  travel=sandbox_pickup_integer(e."roadMatrix"->'seconds'->(i-1)->i);
  wait_seconds=GREATEST(0,ceil((ready_ms-projected_ms)::numeric/1000)::bigint-seconds-travel);
  IF wait_seconds>(facts->>'waitCap')::bigint THEN RAISE EXCEPTION 'Remaining readiness wait exceeds current policy'; END IF;
  meters=meters+sandbox_pickup_integer(e."roadMatrix"->'meters'->(i-1)->i);seconds=seconds+travel+wait_seconds;
  arrival_ms=projected_ms+seconds*1000;
  IF meters>2147483647 OR seconds>2147483647 OR arrival_ms>8640000000000000 OR arrival_ms>sandbox_pickup_integer(stop->'deadline',8640000000000000) THEN RAISE EXCEPTION 'Remaining road/deadline budget exceeded'; END IF;
  arrivals=jsonb_set(arrivals,ARRAY[stop->>'key'],to_jsonb(arrival_ms));
 END LOOP;
 expected=jsonb_build_object('stops',remaining,'meters',meters,'seconds',seconds,'arrivals',arrivals,'road',e."roadMatrix"-'meters'-'seconds');
 IF e."routeAfter" IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Exact recomputed remaining pickup route required'; END IF;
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
  IF OLD.active AND NOT NEW.active AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "assignmentId"=OLD.id AND kind='RIDER_ACKNOWLEDGED') AND NOT EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" WHERE "assignmentId"=OLD.id AND "orderId"=OLD."orderId" AND "routeId"=OLD."routeId" AND "createdTransactionId"=txid_current()) THEN RAISE EXCEPTION 'Acknowledged goods require audited assignment closure'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION sandbox_ack_vendor_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status::text='DELIVERED' AND OLD.status::text<>'DELIVERED' THEN
  IF OLD.status::text<>'PICKED_UP' OR NEW.version<>OLD.version+1 OR NOT EXISTS(
   SELECT 1 FROM "SandboxDeliveryCompletion" c WHERE c."orderId"=OLD."orderId" AND c."createdTransactionId"=txid_current() AND c."vendorOrderIds" ? OLD.id)
  THEN RAISE EXCEPTION 'Delivered vendor state requires current audited synthetic completion'; END IF;
 ELSIF OLD.status::text='DELIVERED' AND NEW.status::text<>'DELIVERED' THEN RAISE EXCEPTION 'Completed vendor history requires audited resolution';
 END IF;
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED')
 AND ((NEW.status::text NOT IN ('PICKED_UP','DELIVERED')) OR NEW.version<OLD.version)
 THEN RAISE EXCEPTION 'Acknowledged pickup history requires audited resolution'; END IF;RETURN NEW;
END; $$;
CREATE FUNCTION sandbox_delivery_completed_set_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_order text;new_order text;
BEGIN
 IF TG_OP<>'INSERT' THEN old_order=OLD."orderId"; END IF;
 IF TG_OP<>'DELETE' THEN new_order=NEW."orderId"; END IF;
 IF TG_OP='INSERT' AND NEW.status::text='DELIVERED' THEN RAISE EXCEPTION 'Delivered vendor insertion is disabled'; END IF;
 IF TG_OP='UPDATE' AND new_order IS NOT DISTINCT FROM old_order THEN RETURN NEW; END IF;
 PERFORM id FROM "Order" WHERE id IN (old_order,new_order) ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" WHERE "orderId" IN (old_order,new_order)) THEN RAISE EXCEPTION 'Completed master vendor set is immutable'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER a_sandbox_delivery_completed_set_guard BEFORE INSERT OR DELETE OR UPDATE OF "orderId" ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_completed_set_guard();
CREATE FUNCTION sandbox_delivery_completed_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" WHERE "assignmentId"=OLD.id) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Completed assignment history is immutable'; END IF;
  IF NEW.active OR (NEW."orderId",NEW."routeId",NEW."acceptedAt") IS DISTINCT FROM (OLD."orderId",OLD."routeId",OLD."acceptedAt")
  THEN RAISE EXCEPTION 'Completed assignment cannot reactivate or rebind'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER a_sandbox_delivery_completed_assignment_guard BEFORE UPDATE OR DELETE ON "DispatchAssignment" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_completed_assignment_guard();
CREATE FUNCTION sandbox_delivery_completed_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" WHERE "orderId"=OLD.id) THEN
  IF OLD.status::text<>'DELIVERED' THEN
   IF NEW.status::text<>'DELIVERED' OR NEW.version<>OLD.version+1 OR NOT EXISTS(SELECT 1 FROM "SandboxDeliveryCompletion" WHERE "orderId"=OLD.id AND "createdTransactionId"=txid_current())
   THEN RAISE EXCEPTION 'Exact native completion master transition required'; END IF;
  ELSIF NEW.status::text<>'DELIVERED' THEN RAISE EXCEPTION 'Completed master history requires audited resolution'; END IF;
 ELSIF NEW.status::text='DELIVERED' AND OLD.status::text<>'DELIVERED' AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "orderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED')
 THEN RAISE EXCEPTION 'Collected native master requires independent audited completion'; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER a_sandbox_delivery_completed_order_guard BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_completed_order_guard();
CREATE FUNCTION sandbox_delivery_completion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source record;snap record;manifest jsonb;declared_manifest jsonb;route_orders text[];
BEGIN
 IF NEW."protocolVersion"<>1 OR NEW.version<>1 OR NEW.kind<>'SYNTHETIC_DELIVERY_COMPLETED' OR NEW."actorRole"<>'CUSTOMER'
 OR NEW."createdTransactionId"<>txid_current() OR NEW."occurredAt" IS DISTINCT FROM transaction_timestamp()::timestamptz(3)
 THEN RAISE EXCEPTION 'Owned transaction-stamped independent synthetic completion required'; END IF;
 SELECT d.*,ack."actorId" AS customer_actor,ack."occurredAt" AS ack_at,ack."orderId" AS ack_order
 INTO source FROM "SandboxDeliveryAcknowledgement" ack JOIN "SandboxDeliveryDeclaration" d ON d.id=ack."declarationId"
 WHERE ack.id=NEW."acknowledgementId" AND ack."protocolVersion"=1 AND ack.version=2 AND ack.kind='CUSTOMER_DELIVERY_ACKNOWLEDGED' AND ack."actorRole"='CUSTOMER';
 IF NOT FOUND OR source."orderId"<>NEW."orderId" OR source.ack_order<>NEW."orderId" OR source."customerId"<>NEW."actorId" OR source.customer_actor<>NEW."actorId"
 OR source."actorId"=NEW."actorId" OR source."riderId"<>NEW."riderId" OR source."riderUserId"<>NEW."riderUserId"
 OR source."assignmentId"<>NEW."assignmentId" OR source."assignmentAcceptedAt"<>NEW."assignmentAcceptedAt" OR source."routeId"<>NEW."routeId"
 OR NEW."occurredAt"<source.ack_at THEN RAISE EXCEPTION 'Both exact independent original delivery statements required'; END IF;
 SELECT array_agg("orderId" ORDER BY "orderId") INTO route_orders FROM "DispatchAssignment" WHERE "routeId"=NEW."routeId" AND active;
 route_orders=array_append(COALESCE(route_orders,'{}'),NEW."orderId");
 PERFORM id FROM "Order" WHERE id=ANY(route_orders) ORDER BY id FOR UPDATE;
 PERFORM sandbox_order_finance_fences(route_orders);
 PERFORM id FROM "VendorOrder" WHERE "orderId"=ANY(route_orders) ORDER BY id FOR UPDATE;
 PERFORM id FROM "Rider" WHERE id=NEW."riderId" FOR UPDATE;
 PERFORM id FROM "User" WHERE id IN (NEW."actorId",NEW."riderUserId") ORDER BY id FOR SHARE;
 SELECT o.id INTO snap FROM "Order" o JOIN "DeliveryQuote" q ON q.id=o."quoteId" JOIN "Region" region ON region.id=o."regionId"
 JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId" JOIN "Rider" r ON r.id=rt."riderId"
 JOIN "User" ru ON ru.id=r."userId" JOIN "User" customer ON customer.id=o."customerId"
 WHERE o.id=NEW."orderId" AND o."isSandbox" AND q."isMock" AND o.currency='EGP' AND q."customerId"=o."customerId" AND q."regionId"=o."regionId"
 AND o."customerId"=NEW."actorId" AND customer.role='CUSTOMER' AND customer."isActive" AND region."isActive"
 AND o.status='OUT_FOR_DELIVERY' AND o.version=NEW."orderVersion" AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND a.id=NEW."assignmentId" AND a.active AND a."acceptedAt"=NEW."assignmentAcceptedAt" AND rt.id=NEW."routeId" AND NOT rt."isFrozen"
 AND rt.version=NEW."routeVersion" AND rt.plan=NEW."routeBefore" AND r.id=NEW."riderId" AND ru.id=NEW."riderUserId" AND ru.role='RIDER' AND ru."isActive"
 AND r.status IN ('ACTIVE','INACTIVE') AND r."regionId"=o."regionId" AND r."vehicleType"=o."chosenVehicleType" AND r."operationVersion"=NEW."riderOperationVersion"
 AND customer.id<>ru.id AND EXISTS(SELECT 1 FROM "DispatchJob" job JOIN "DispatchEvent" accepted ON accepted."jobId"=job.id
 WHERE job."orderId"=o.id AND job.state='ASSIGNED' AND accepted.action='RIDER_ACCEPTED_ASSIGNMENT' AND accepted."actorId"=ru.id
 AND accepted.detail->>'riderId'=r.id AND accepted.detail->>'routeId'=rt.id AND accepted."createdAt">=a."acceptedAt")
 AND NOT EXISTS(SELECT 1 FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
 WHERE v."orderId"=o.id AND (v.status<>'PICKED_UP' OR b."regionId"<>o."regionId" OR merchant.category='PHARMACY'));
 IF NOT FOUND THEN RAISE EXCEPTION 'Current original actors and complete next native dropoff required'; END IF;
 SELECT jsonb_agg(id ORDER BY id) INTO manifest FROM "VendorOrder" WHERE "orderId"=NEW."orderId";
 SELECT jsonb_agg(p->'vendorOrderId' ORDER BY p->>'vendorOrderId') INTO declared_manifest FROM jsonb_array_elements(source.pickups) p;
 IF manifest IS NULL OR manifest IS DISTINCT FROM NEW."vendorOrderIds" OR manifest IS DISTINCT FROM declared_manifest THEN RAISE EXCEPTION 'Exact complete native vendor set required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=NEW."orderId"
 AND (sandbox_finance_review_reason(i.id) IS NOT NULL OR EXISTS(SELECT 1 FROM "SandboxFundingInstruction" h JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id
 WHERE h."intentId"=i.id AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR
 (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))))
 THEN RAISE EXCEPTION 'Current financial review holds prevent synthetic completion'; END IF;
 PERFORM sandbox_delivery_progress_validate(NEW);RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_delivery_completion_guard BEFORE INSERT ON "SandboxDeliveryCompletion" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_completion_guard();
CREATE FUNCTION sandbox_delivery_completion_effects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "VendorOrder" SET status='DELIVERED',version=version+1 WHERE "orderId"=NEW."orderId";
 UPDATE "Order" SET status='DELIVERED',version=version+1,"updatedAt"=transaction_timestamp() WHERE id=NEW."orderId" AND version=NEW."orderVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic completion master snapshot changed'; END IF;
 UPDATE "DispatchRoute" SET plan=NEW."routeAfter",version=version+1,"updatedAt"=transaction_timestamp() WHERE id=NEW."routeId" AND version=NEW."routeVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic completion route snapshot changed'; END IF;
 UPDATE "DispatchAssignment" SET active=false WHERE id=NEW."assignmentId" AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic completion assignment changed'; END IF;
 UPDATE "DispatchJob" SET state='COMPLETED',version=version+1,"updatedAt"=transaction_timestamp() WHERE "orderId"=NEW."orderId" AND state='ASSIGNED';
 IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic completion accepted job changed'; END IF;
 INSERT INTO "DispatchEvent"(id,"jobId","actorId",action,detail,"createdAt")
 SELECT 'delivery-completion:'||NEW.id,id,NEW."actorId",'SANDBOX_DELIVERY_COMPLETED',
 jsonb_build_object('completionId',NEW.id,'isSandbox',true,'physicalDeliveryVerified',false),transaction_timestamp()
 FROM "DispatchJob" WHERE "orderId"=NEW."orderId";
 -- The retained assignment phantom fence already advances the Rider once.
 IF NOT EXISTS(SELECT 1 FROM "Rider" WHERE id=NEW."riderId" AND "operationVersion"=NEW."riderOperationVersion"+1) THEN RAISE EXCEPTION 'Exact completion Rider fence required'; END IF;
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('delivery-completion:'||NEW.id,NEW."actorId",'SANDBOX_DELIVERY_COMPLETED','SandboxDeliveryCompletion',NEW.id,
 jsonb_build_object('orderId',NEW."orderId",'acknowledgementId',NEW."acknowledgementId",'version',NEW.version));RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_delivery_completion_effects AFTER INSERT ON "SandboxDeliveryCompletion" FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_completion_effects();
COMMIT;

