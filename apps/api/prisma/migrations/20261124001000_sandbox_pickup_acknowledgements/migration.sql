-- Owned synthetic two-party pickup only. No live APIs, sender, fees or money.
-- All operational effects are part of the same immutable ACK transaction.
ALTER TABLE "SandboxCustodyEvent"
 ADD COLUMN "routeBefore" JSONB, ADD COLUMN "routeAfter" JSONB, ADD COLUMN "roadMatrix" JSONB,
 ADD COLUMN "routeProjectedAt" TIMESTAMPTZ(3), ADD COLUMN "policyVersion" INTEGER, ADD COLUMN "riderOperationVersion" INTEGER;
CREATE INDEX "OrderItem_vendorOrderId_idx" ON "OrderItem"("vendorOrderId");
CREATE INDEX "SandboxCustodyEvent_routeId_kind_routeVersion_idx" ON "SandboxCustodyEvent"("routeId",kind,"routeVersion");
ALTER TABLE "SandboxCustodyEvent" DROP CONSTRAINT sandbox_custody_initial_declaration_check;
ALTER TABLE "SandboxCustodyEvent" ADD CONSTRAINT sandbox_custody_two_party_check CHECK (
 char_length(id) BETWEEN 1 AND 128 AND btrim(id)=id AND "protocolVersion"=1 AND "routeVersion">=0 AND "vendorOrderVersion">=0 AND (
 (version=1 AND kind='MERCHANT_DECLARED' AND "actorRole"='MERCHANT' AND "declarationId" IS NULL
 AND "routeBefore" IS NULL AND "routeAfter" IS NULL AND "roadMatrix" IS NULL AND "routeProjectedAt" IS NULL AND "policyVersion" IS NULL AND "riderOperationVersion" IS NULL)
 OR (version=2 AND kind='RIDER_ACKNOWLEDGED' AND "actorRole"='RIDER' AND "declarationId" IS NOT NULL
 AND "routeBefore" IS NOT NULL AND "routeAfter" IS NOT NULL AND "roadMatrix" IS NOT NULL AND "routeProjectedAt" IS NOT NULL
 AND "policyVersion" IS NOT NULL AND "policyVersion">=1 AND "riderOperationVersion" IS NOT NULL AND "riderOperationVersion">=0)));
-- Retain the existing merchant guard byte-for-byte; its trigger applies to v1.
DROP TRIGGER sandbox_custody_event_guard ON "SandboxCustodyEvent";
CREATE TRIGGER sandbox_custody_event_guard BEFORE INSERT ON "SandboxCustodyEvent" FOR EACH ROW WHEN (NEW.kind='MERCHANT_DECLARED') EXECUTE FUNCTION sandbox_custody_event_guard();

-- Fresh relational cargo/coverage validation shared by ACK and deferred checks.
CREATE FUNCTION sandbox_pickup_integer(value jsonb, maximum bigint DEFAULT 2147483647) RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE n numeric;
BEGIN
 IF value IS NULL OR jsonb_typeof(value)<>'number' OR (value#>>'{}') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Bounded integer pickup fact required'; END IF;
 n=(value#>>'{}')::numeric;
 IF n<0 OR n>maximum THEN RAISE EXCEPTION 'Pickup integer overflow'; END IF;
 RETURN n::bigint;
END; $$;
CREATE FUNCTION sandbox_pickup_route_shape(route_id text, route_plan jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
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
 IF weight_cap<=0 OR volume_cap<=0 OR jsonb_typeof(route_plan->'stops') IS DISTINCT FROM 'array' OR jsonb_array_length(route_plan->'stops')=0 THEN RAISE EXCEPTION 'Complete pickup route required'; END IF;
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

CREATE FUNCTION sandbox_pickup_progress_validate(e "SandboxCustodyEvent") RETURNS void LANGUAGE plpgsql AS $$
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
 IF n<2 OR old_stops->0->>'kind'<>'PICKUP' OR old_stops->0->>'vendorOrderId'<>e."vendorOrderId" OR old_stops->0->>'orderId'<>e."orderId"
  OR (facts->'vendors'->e."vendorOrderId"->>'status') IS DISTINCT FROM 'READY'
  OR sandbox_pickup_integer(old_stops->0->'deadline',8640000000000000)<projected_ms THEN RAISE EXCEPTION 'Exact next ready pickup required'; END IF;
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

CREATE FUNCTION sandbox_pickup_ack_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snap record; declaration record; paid bigint; collected bigint;
BEGIN
 IF NOT sandbox_custody_owned_schema() OR NEW."protocolVersion"<>1 OR NEW.version<>2 OR NEW.kind<>'RIDER_ACKNOWLEDGED'
 OR NEW."actorRole"<>'RIDER' OR NEW."declarationId" IS NULL OR NEW."createdTransactionId"<>txid_current()
 OR NEW."occurredAt" IS DISTINCT FROM transaction_timestamp()::timestamptz(3)
 THEN RAISE EXCEPTION 'Owned synthetic independent Rider acknowledgement required'; END IF;
 -- Existing financial lock also touches the mixed-isolation monotonic fence.
 -- Assignment/route guards lock the same Order and intent before checking facts.
 SELECT * INTO declaration FROM "SandboxCustodyEvent" WHERE id=NEW."declarationId";
 IF NOT FOUND OR declaration.kind<>'MERCHANT_DECLARED' OR declaration.version<>1 OR declaration."actorRole"<>'MERCHANT'
 OR declaration."actorId"=NEW."actorId" OR NEW."actorId"<>NEW."riderUserId"
 OR (declaration."orderId",declaration."vendorOrderId",declaration."merchantBranchId",declaration."riderId",declaration."riderUserId",declaration."assignmentId",declaration."assignmentAcceptedAt",declaration."routeId",declaration."intentId")
 IS DISTINCT FROM (NEW."orderId",NEW."vendorOrderId",NEW."merchantBranchId",NEW."riderId",NEW."riderUserId",NEW."assignmentId",NEW."assignmentAcceptedAt",NEW."routeId",NEW."intentId")
 OR NEW."occurredAt"<declaration."occurredAt" THEN RAISE EXCEPTION 'Exact independent original Rider and merchant declaration required'; END IF;
 -- Same master-first order as dispatch, cancellation, finance and preparation.
 PERFORM o.id FROM "Order" o JOIN "DispatchAssignment" a ON a."orderId"=o.id WHERE a."routeId"=NEW."routeId" AND a.active ORDER BY o.id FOR UPDATE OF o;
 PERFORM sandbox_order_finance_fences(ARRAY(SELECT "orderId" FROM "DispatchAssignment" WHERE "routeId"=NEW."routeId" AND active));
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 PERFORM v.id FROM "VendorOrder" v JOIN "DispatchAssignment" a ON a."orderId"=v."orderId" WHERE a."routeId"=NEW."routeId" AND a.active ORDER BY v.id FOR UPDATE OF v;
 PERFORM i.id FROM "OrderItem" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "DispatchAssignment" a ON a."orderId"=v."orderId" WHERE a."routeId"=NEW."routeId" AND a.active ORDER BY i.id FOR SHARE OF i;
 PERFORM b.id FROM "VendorBranch" b JOIN "VendorOrder" v ON v."branchId"=b.id JOIN "DispatchAssignment" a ON a."orderId"=v."orderId" WHERE a."routeId"=NEW."routeId" AND a.active ORDER BY b.id FOR SHARE OF b;
 PERFORM id FROM "Rider" WHERE id=NEW."riderId" FOR UPDATE;
 PERFORM id FROM "DispatchRoute" WHERE id=NEW."routeId" FOR UPDATE;
 PERFORM p.id FROM "VehiclePolicy" p JOIN "Rider" r ON r."regionId"=p."regionId" AND r."vehicleType"=p."vehicleType" WHERE r.id=NEW."riderId" FOR SHARE OF p;
 PERFORM id FROM "User" WHERE id IN (NEW."actorId",declaration."actorId") ORDER BY id FOR SHARE;
 PERFORM "branchId" FROM "BranchMembership" WHERE "userId"=declaration."actorId" AND "branchId"=NEW."merchantBranchId" FOR SHARE;
 SELECT i.mode,i."expectedPiasters" AS goods,rt.plan,a."acceptedAt" AS accepted_at
 INTO snap FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId"
 JOIN "Region" region ON region.id=o."regionId"
 JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
 JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id
 JOIN "SandboxFundingConsent" c ON c."intentId"=i.id
 JOIN "DeliveryQuote" q ON q.id=o."quoteId"
 JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId"
 JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" ru ON ru.id=r."userId"
 JOIN "User" actor ON actor.id=declaration."actorId"
 WHERE o.id=NEW."orderId" AND v.id=NEW."vendorOrderId" AND b.id=NEW."merchantBranchId" AND i.id=NEW."intentId"
 AND a.id=NEW."assignmentId" AND rt.id=NEW."routeId" AND r.id=NEW."riderId" AND ru.id=NEW."riderUserId"
 AND o."isSandbox" AND q."isMock" AND q."customerId"=o."customerId" AND q."regionId"=o."regionId"
 AND o.currency='EGP' AND i.currency='EGP' AND i."isSandbox" AND i."expectedPiasters"=v."itemTotalPiasters"
 AND o.status IN ('CONFIRMED','PICKING_UP') AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND v.status='READY' AND v.version=NEW."vendorOrderVersion" AND b."isActive" AND merchant."isActive" AND merchant.category<>'PHARMACY'
 AND region."isActive" AND b."regionId"=o."regionId" AND r."regionId"=o."regionId"
 AND a.active AND a."acceptedAt"=NEW."assignmentAcceptedAt" AND rt.version=NEW."routeVersion" AND NOT rt."isFrozen"
 AND r.status IN ('ACTIVE','INACTIVE') AND r."vehicleType"=o."chosenVehicleType" AND ru.role='RIDER' AND ru."isActive"
 AND actor.role='MERCHANT' AND actor."isActive" AND actor.id<>ru.id AND ru.id=NEW."actorId"
 AND EXISTS(SELECT 1 FROM "BranchMembership" WHERE "userId"=actor.id AND "branchId"=b.id)
 AND c."customerId"=o."customerId" AND c."merchantBranchId"=b.id AND c."termsVersion"='SANDBOX_GOODS_V1'
 AND c.rail=CASE i.mode WHEN 'RIDER_COD' THEN 'CASH_ON_DELIVERY' WHEN 'CUSTOMER_DIRECT' THEN 'SANDBOX_MANUAL' WHEN 'PLATFORM_MERCHANT' THEN 'SANDBOX_PSP' WHEN 'PLATFORM_RIDER' THEN 'SANDBOX_PSP' END
 AND EXISTS(SELECT 1 FROM "DispatchJob" job JOIN "DispatchEvent" e ON e."jobId"=job.id
  WHERE job."orderId"=o.id AND e.action='RIDER_ACCEPTED_ASSIGNMENT' AND e."actorId"=ru.id
  AND e.detail->>'riderId'=r.id AND e.detail->>'routeId'=rt.id AND e."createdAt">=a."acceptedAt")
 AND rt.plan->'stops'->0->>'kind'='PICKUP' AND rt.plan->'stops'->0->>'orderId'=o.id
 AND rt.plan->'stops'->0->>'vendorOrderId'=v.id
 AND (rt.plan->'stops'->0->>'lat')::numeric=b.latitude AND (rt.plan->'stops'->0->>'lng')::numeric=b.longitude;
 IF NOT FOUND OR NEW."occurredAt"<snap.accepted_at THEN RAISE EXCEPTION 'Current scoped consent, accepted assignment and next ready pickup required'; END IF;
 IF sandbox_finance_review_reason(NEW."intentId") IS NOT NULL OR EXISTS(
  SELECT 1 FROM "SandboxFundingInstruction" h JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id
  WHERE h."intentId"=NEW."intentId" AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED')
   OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))
 THEN RAISE EXCEPTION 'Canonical funding review hold prevents acknowledgement'; END IF;
 SELECT COALESCE(sum(t."amountPiasters"),0)::bigint INTO paid FROM "SandboxFundingTransfer" t
 LEFT JOIN "SandboxFundingConfirmation" confirmation ON confirmation."transferId"=t.id
 LEFT JOIN "SandboxFundingClaim" claim ON claim.id=confirmation."claimId"
 LEFT JOIN "SandboxFundingOutgoingReceipt" outgoing ON outgoing."transferId"=t.id
 WHERE t."intentId"=NEW."intentId" AND t.flow=CASE snap.mode WHEN 'RIDER_COD' THEN 'RIDER_TO_MERCHANT' WHEN 'PLATFORM_RIDER' THEN 'RIDER_TO_MERCHANT' WHEN 'CUSTOMER_DIRECT' THEN 'CUSTOMER_TO_MERCHANT' WHEN 'PLATFORM_MERCHANT' THEN 'PLATFORM_TO_MERCHANT' END
 AND ((t.flow='RIDER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL AND claim."riderId"=NEW."riderId")
  OR (t.flow='CUSTOMER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL)
  OR (t.flow='PLATFORM_TO_MERCHANT' AND outgoing."transferId" IS NOT NULL));
 IF paid<>snap.goods THEN RAISE EXCEPTION 'Exact canonical merchant principal required'; END IF;
 IF snap.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') THEN
  SELECT COALESCE(sum(t."amountPiasters"),0)::bigint INTO collected FROM "SandboxFundingTransfer" t
  JOIN "SandboxFundingConfirmation" c ON c."transferId"=t.id WHERE t."intentId"=NEW."intentId" AND t.flow='CUSTOMER_TO_PLATFORM';
  IF collected<snap.goods THEN RAISE EXCEPTION 'Canonical platform funding required'; END IF;
 END IF;
 IF NEW."routeBefore" IS NOT NULL AND NEW."routeBefore" IS DISTINCT FROM snap.plan THEN RAISE EXCEPTION 'Route before snapshot changed'; END IF;
 NEW."routeBefore"=snap.plan;
 PERFORM sandbox_pickup_progress_validate(NEW);
 RETURN NEW;
END; $$;

CREATE TRIGGER sandbox_pickup_ack_guard BEFORE INSERT ON "SandboxCustodyEvent" FOR EACH ROW WHEN (NEW.kind='RIDER_ACKNOWLEDGED') EXECUTE FUNCTION sandbox_pickup_ack_guard();
CREATE FUNCTION sandbox_pickup_ack_effects() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "VendorOrder" SET status='PICKED_UP',version=version+1 WHERE id=NEW."vendorOrderId" AND status='READY' AND version=NEW."vendorOrderVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Pickup vendor snapshot changed'; END IF;
 UPDATE "Order" SET status=CASE WHEN EXISTS(SELECT 1 FROM "VendorOrder" WHERE "orderId"=NEW."orderId" AND status<>'PICKED_UP') THEN 'PICKING_UP'::"OrderStatus" ELSE 'OUT_FOR_DELIVERY'::"OrderStatus" END,version=version+1 WHERE id=NEW."orderId";
 UPDATE "DispatchRoute" SET plan=NEW."routeAfter",version=version+1,"updatedAt"=transaction_timestamp() WHERE id=NEW."routeId" AND version=NEW."routeVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Pickup route snapshot changed'; END IF;
 UPDATE "Rider" SET "operationVersion"="operationVersion"+1 WHERE id=NEW."riderId" AND "operationVersion"=NEW."riderOperationVersion";
 IF NOT FOUND THEN RAISE EXCEPTION 'Pickup Rider snapshot changed'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_ack_effects AFTER INSERT ON "SandboxCustodyEvent" FOR EACH ROW WHEN (NEW.kind='RIDER_ACKNOWLEDGED') EXECUTE FUNCTION sandbox_pickup_ack_effects();
CREATE OR REPLACE FUNCTION sandbox_custody_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "AuditLog"(id,"actorId",action,"entityKind","entityId","detailJson")
 VALUES('custody:'||NEW.id,NEW."actorId",CASE WHEN NEW.kind='RIDER_ACKNOWLEDGED' THEN 'SANDBOX_CUSTODY_ACKNOWLEDGED' ELSE 'SANDBOX_CUSTODY_DECLARED' END,'SandboxCustodyEvent',NEW.id,
 jsonb_build_object('orderId',NEW."orderId",'vendorOrderId',NEW."vendorOrderId",'riderId',NEW."riderId",'assignmentId',NEW."assignmentId",'version',NEW.version));
 RETURN NEW;
END; $$;

-- Assignment phantoms must touch the same monotonic Rider fence. A stale
-- SERIALIZABLE ACK cannot omit an assignment inserted under READ COMMITTED.
CREATE FUNCTION sandbox_custody_assignment_fence() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF OLD.active AND NOT NEW.active AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "assignmentId"=OLD.id AND kind='RIDER_ACKNOWLEDGED') THEN RAISE EXCEPTION 'Acknowledged goods require audited assignment closure'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_assignment_fence BEFORE INSERT OR UPDATE OR DELETE ON "DispatchAssignment" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_assignment_fence();

CREATE FUNCTION sandbox_ack_route_check(route_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE route record;last_version integer;
BEGIN
 SELECT max("routeVersion") INTO last_version FROM "SandboxCustodyEvent" WHERE "routeId"=route_id AND kind='RIDER_ACKNOWLEDGED';
 IF last_version IS NULL THEN RETURN; END IF;
 SELECT * INTO route FROM "DispatchRoute" WHERE id=route_id;
 IF NOT FOUND OR route.version<=last_version THEN RAISE EXCEPTION 'Acknowledged route version cannot rewind'; END IF;
 -- Whole-order cancellation is always allowed to freeze and retain history.
 -- Resuming, releasing or changing custody requires a future audited workflow.
 IF NOT route."isFrozen" THEN PERFORM sandbox_pickup_route_shape(route_id,route.plan); END IF;
END; $$;
CREATE FUNCTION sandbox_ack_route_constraint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='DispatchRoute' THEN PERFORM sandbox_ack_route_check(NEW.id);
 ELSE
  IF TG_OP<>'INSERT' THEN PERFORM sandbox_ack_route_check(OLD."routeId"); END IF;
  IF TG_OP<>'DELETE' THEN PERFORM sandbox_ack_route_check(NEW."routeId"); END IF;
 END IF;RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_ack_route_integrity AFTER INSERT OR UPDATE ON "DispatchRoute" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_ack_route_constraint();
CREATE CONSTRAINT TRIGGER sandbox_ack_assignment_integrity AFTER INSERT OR UPDATE OR DELETE ON "DispatchAssignment" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_ack_route_constraint();

CREATE FUNCTION sandbox_ack_vendor_state_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED')
 AND (NEW.status<>'PICKED_UP' OR NEW.version<OLD.version) THEN RAISE EXCEPTION 'Acknowledged pickup history requires audited resolution'; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_ack_vendor_state_guard BEFORE UPDATE ON "VendorOrder" FOR EACH ROW EXECUTE FUNCTION sandbox_ack_vendor_state_guard();

CREATE FUNCTION sandbox_custody_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE vendor_ids text[];
BEGIN
 IF TG_OP='INSERT' THEN vendor_ids=ARRAY[NEW."vendorOrderId"];
 ELSIF TG_OP='DELETE' THEN vendor_ids=ARRAY[OLD."vendorOrderId"];
 ELSE vendor_ids=ARRAY[OLD."vendorOrderId",NEW."vendorOrderId"]; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=ANY(vendor_ids)) THEN
  IF TG_OP='UPDATE' AND to_jsonb(NEW) IS NOT DISTINCT FROM to_jsonb(OLD) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Declared custody item snapshots are immutable';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_custody_item_guard BEFORE INSERT OR UPDATE OR DELETE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION sandbox_custody_item_guard();

CREATE FUNCTION sandbox_ack_monotonic_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='Rider' THEN
  IF NEW."operationVersion"<OLD."operationVersion" AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "riderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED') THEN RAISE EXCEPTION 'Acknowledged Rider counter cannot rewind'; END IF;
 ELSIF TG_TABLE_NAME='DispatchRoute' THEN
  IF EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "routeId"=OLD.id AND kind='RIDER_ACKNOWLEDGED')
  AND (NEW.version<OLD.version OR (NEW.plan IS DISTINCT FROM OLD.plan AND NEW.version<=OLD.version)) THEN RAISE EXCEPTION 'Acknowledged route changes require a new version'; END IF;
 ELSE
  IF NEW.version<OLD.version AND EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "orderId"=OLD.id AND kind='RIDER_ACKNOWLEDGED') THEN RAISE EXCEPTION 'Acknowledged master version cannot rewind'; END IF;
 END IF;RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_ack_monotonic_guard BEFORE UPDATE ON "Rider" FOR EACH ROW EXECUTE FUNCTION sandbox_ack_monotonic_guard();
CREATE TRIGGER sandbox_ack_monotonic_guard BEFORE UPDATE ON "DispatchRoute" FOR EACH ROW EXECUTE FUNCTION sandbox_ack_monotonic_guard();
CREATE TRIGGER sandbox_ack_monotonic_guard BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION sandbox_ack_monotonic_guard();
