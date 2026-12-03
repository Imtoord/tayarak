-- Repairs from docs/AUDIT_2026-12.md. Forward only: existing functions are replaced with the
-- same bodies and the marked differences. No row is changed and no money is moved.
BEGIN;

-- The Rider who completed this branch's delivery, taken from the immutable completion.
CREATE FUNCTION sandbox_delivered_rider(intent_id text) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT c."riderId" FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
 JOIN "SandboxDeliveryCompletion" c ON c."orderId"=o.id
 WHERE i.id=intent_id AND o.status::text='DELIVERED' AND v.status::text='DELIVERED' AND c."vendorOrderIds" ? v.id;
$$;

-- A1. Lateness is history, not a reason to refuse an accepted pickup or delivery.
-- New work is still planned within its deadline by the dispatcher.
CREATE OR REPLACE FUNCTION sandbox_pickup_progress_validate(e "SandboxCustodyEvent") RETURNS void LANGUAGE plpgsql AS $$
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
  OR (facts->'vendors'->e."vendorOrderId"->>'status') IS DISTINCT FROM 'READY' THEN RAISE EXCEPTION 'Exact next ready pickup required'; END IF;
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
  IF meters>2147483647 OR seconds>172800 OR arrival_ms>8640000000000000 THEN RAISE EXCEPTION 'Remaining road budget exceeded'; END IF;
  arrivals=jsonb_set(arrivals,ARRAY[stop->>'key'],to_jsonb(arrival_ms));
 END LOOP;
 expected=jsonb_build_object('stops',remaining,'meters',meters,'seconds',seconds,'arrivals',arrivals,'road',e."roadMatrix"-'meters'-'seconds');
 IF e."routeAfter" IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Exact recomputed remaining pickup route required'; END IF;
END; $$;

CREATE OR REPLACE FUNCTION sandbox_delivery_progress_validate(e "SandboxDeliveryCompletion") RETURNS void LANGUAGE plpgsql AS $$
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
  IF meters>2147483647 OR seconds>172800 OR arrival_ms>8640000000000000 THEN RAISE EXCEPTION 'Remaining road budget exceeded'; END IF;
  arrivals=jsonb_set(arrivals,ARRAY[stop->>'key'],to_jsonb(arrival_ms));
 END LOOP;
 expected=jsonb_build_object('stops',remaining,'meters',meters,'seconds',seconds,'arrivals',arrivals,'road',e."roadMatrix"-'meters'-'seconds');
 IF e."routeAfter" IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Exact recomputed remaining pickup route required'; END IF;
END; $$;

-- A2. Money that the Rider advanced can be repaid and recorded after the delivery is complete.
CREATE OR REPLACE FUNCTION sandbox_claim_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE scope record;
BEGIN
 PERFORM sandbox_finance_intent_lock(NEW."intentId");
 SELECT i.mode,i."expectedPiasters",v."branchId",o."customerId",o."regionId",b."regionId" AS branch_region,u.role INTO scope
 FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
 JOIN "User" u ON u.id=NEW."submittedById" AND u."isActive" WHERE i.id=NEW."intentId" AND merchant.category<>'PHARMACY';
 IF NOT FOUND OR scope."branchId"<>NEW."merchantBranchId" OR scope."regionId"<>scope.branch_region OR NEW."amountPiasters">scope."expectedPiasters" THEN RAISE EXCEPTION 'Exact sandbox claim scope required'; END IF;
 IF NOT ((scope.mode IN ('RIDER_COD','PLATFORM_RIDER') AND NEW.flow='RIDER_TO_MERCHANT' AND scope.role='RIDER') OR
 (scope.mode='RIDER_COD' AND NEW.flow='CUSTOMER_TO_RIDER' AND scope.role='CUSTOMER' AND scope."customerId"=NEW."submittedById") OR
 (scope.mode='CUSTOMER_DIRECT' AND NEW.flow='CUSTOMER_TO_MERCHANT' AND scope.role='CUSTOMER' AND scope."customerId"=NEW."submittedById") OR
 (scope.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') AND NEW.flow='CUSTOMER_TO_PLATFORM' AND scope.role='CUSTOMER' AND scope."customerId"=NEW."submittedById")) THEN RAISE EXCEPTION 'Payer cannot submit this direction'; END IF;
 IF NEW.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER') THEN
  IF NEW."riderId" IS NULL OR NOT EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "DispatchRoute" route ON route.id=a."routeId" JOIN "Rider" r ON r.id=route."riderId" JOIN "User" rider_user ON rider_user.id=r."userId" JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id WHERE i.id=NEW."intentId" AND a.active AND r.id=NEW."riderId" AND r."regionId"=scope."regionId" AND rider_user."isActive" AND rider_user.role='RIDER' AND (scope.role<>'RIDER' OR r."userId"=NEW."submittedById"))
   AND NOT (NEW.flow='CUSTOMER_TO_RIDER' AND sandbox_delivered_rider(NEW."intentId")=NEW."riderId") THEN RAISE EXCEPTION 'Current accepted rider required'; END IF;
 ELSIF NEW."riderId" IS NOT NULL THEN RAISE EXCEPTION 'Unexpected rider identity'; END IF;
 NEW."createdAt"=statement_timestamp(); RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION sandbox_supported_claim_open(claim_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; latest record;
BEGIN
 SELECT "intentId" INTO c FROM "SandboxFundingClaim" WHERE id=claim_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Claim required'; END IF;
 PERFORM sandbox_finance_intent_lock(c."intentId");
 SELECT claim.*,i.mode,o."customerId",o."regionId" INTO c FROM "SandboxFundingClaim" claim JOIN "SandboxFundingIntent" i ON i.id=claim."intentId"
 JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id JOIN "VendorOrder" v ON v.id=i."vendorOrderId"
 JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId"
 JOIN "User" customer ON customer.id=o."customerId"
 WHERE claim.id=claim_id AND i."isSandbox" AND o."isSandbox" AND ((o.status IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY') AND v.status IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP'))
  OR (claim.flow='CUSTOMER_TO_RIDER' AND sandbox_delivered_rider(i.id)=claim."riderId")) AND m.category<>'PHARMACY' AND b."regionId"=o."regionId"
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=v."branchId" AND claim."merchantBranchId"=v."branchId"
 AND customer.role='CUSTOMER' AND customer."isActive"
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND NOT EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=v.id AND (status<>'UNPAID' OR "paidAt" IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=i.id AND "reversalOfId" IS NOT NULL);
 IF NOT FOUND THEN RAISE EXCEPTION 'Financial context changed'; END IF;
 IF c.flow='CUSTOMER_TO_MERCHANT' THEN
  IF c.mode<>'CUSTOMER_DIRECT' OR c."payerUserId"<>c."customerId" OR c."riderId" IS NOT NULL THEN RAISE EXCEPTION 'Exact direct claim required'; END IF;
 ELSIF c.flow='CUSTOMER_TO_PLATFORM' THEN
  IF c.mode NOT IN ('PLATFORM_MERCHANT','PLATFORM_RIDER') OR c."payerUserId"<>c."customerId" OR c."riderId" IS NOT NULL THEN RAISE EXCEPTION 'Exact platform collection required'; END IF;
 ELSE
  IF NOT ((c.flow='RIDER_TO_MERCHANT' AND c.mode IN ('RIDER_COD','PLATFORM_RIDER')) OR (c.flow='CUSTOMER_TO_RIDER' AND c.mode='RIDER_COD' AND c."payerUserId"=c."customerId")) THEN RAISE EXCEPTION 'Unsupported funding claim'; END IF;
  PERFORM id FROM "Rider" WHERE id=c."riderId" FOR UPDATE;
  IF NOT FOUND OR (NOT EXISTS(SELECT 1 FROM "DispatchAssignment" a JOIN "DispatchRoute" route ON route.id=a."routeId" JOIN "Rider" r ON r.id=route."riderId" JOIN "User" u ON u.id=r."userId"
   JOIN "VendorOrder" v ON v."orderId"=a."orderId" JOIN "SandboxFundingIntent" i ON i."vendorOrderId"=v.id
   WHERE i.id=c."intentId" AND a.active AND r.id=c."riderId" AND r."regionId"=c."regionId" AND u."isActive" AND u.role='RIDER'
   AND (c.flow<>'RIDER_TO_MERCHANT' OR r."userId"=c."payerUserId"))
   AND NOT (c.flow='CUSTOMER_TO_RIDER' AND sandbox_delivered_rider(c."intentId")=c."riderId")) THEN RAISE EXCEPTION 'Exact accepted rider required'; END IF;
 END IF;
 SELECT * INTO latest FROM "SandboxFundingClaimEvent" WHERE "claimId"=claim_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR latest.state NOT IN ('SUBMITTED','VERIFICATION_PENDING') THEN RAISE EXCEPTION 'Open supported claim required'; END IF;
END; $$;

CREATE OR REPLACE FUNCTION sandbox_instruction_budget(intent_id text,except_id text DEFAULT NULL)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
DECLARE scope record; receiver record; held bigint; received bigint; reserved bigint; recovered bigint; profiles integer;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE i."intentId"=intent_id AND sandbox_outgoing_expected_state(a.id)='HELD_PROVIDER_CONFLICT') THEN RAISE EXCEPTION 'Conflicting outgoing evidence requires reconciliation'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" attempt JOIN "SandboxFundingInstruction" instruction ON instruction.id=attempt."instructionId" WHERE instruction."intentId"=intent_id AND EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt.id) AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=instruction.id ORDER BY version DESC LIMIT 1)<>sandbox_outgoing_expected_state(attempt.id))) THEN RAISE EXCEPTION 'Outgoing observations require reconciliation before new spending'; END IF;
 SELECT i.*,o."customerId",o."regionId",b.id AS branch_id,b.label AS branch_label,m.name AS merchant_name INTO scope
 FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" consent ON consent."intentId"=i.id
 JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId" JOIN "User" c ON c.id=o."customerId"
 WHERE i.id=intent_id AND i."isSandbox" AND o."isSandbox" AND i.mode IN ('PLATFORM_MERCHANT','PLATFORM_RIDER')
 AND consent."customerId"=o."customerId" AND consent."merchantBranchId"=b.id AND b."regionId"=o."regionId" AND m.category<>'PHARMACY' AND c."isActive" AND c.role='CUSTOMER'
 AND ((o.status IN ('PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY') AND v.status IN ('PENDING','ACCEPTED','PREPARING','READY','PICKED_UP'))
  OR (i.mode='PLATFORM_RIDER' AND sandbox_delivered_rider(i.id) IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id)
 AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=i.id AND "reversalOfId" IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=v.id AND (status<>'UNPAID' OR "paidAt" IS NOT NULL));
 IF NOT FOUND THEN RAISE EXCEPTION 'Current platform instruction context required'; END IF;
 IF EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t WHERE t."intentId"=intent_id AND NOT sandbox_transfer_canonical(t.id)) THEN RAISE EXCEPTION 'Canonical fund reconciliation required'; END IF;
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
  SELECT recovered-COALESCE(sum(t."amountPiasters"),0) INTO recovered FROM "SandboxFundingOutgoingReceipt" receipt JOIN "SandboxFundingTransfer" t ON t.id=receipt."transferId" JOIN "SandboxFundingExecutionAttempt" a ON a.id=receipt."attemptId" JOIN "SandboxFundingInstruction" x ON x.id=a."instructionId" WHERE t."intentId"=intent_id AND t.flow='PLATFORM_TO_RIDER' AND x."beneficiaryId"=receiver.id;
  flow='PLATFORM_TO_RIDER';kind='RIDER';party_id=receiver.id;label=receiver."displayName";payable=recovered;
 END IF;
 SELECT COALESCE(sum(x."amountPiasters"),0) INTO reserved FROM "SandboxFundingInstruction" x
 JOIN LATERAL(SELECT e.state FROM "SandboxFundingInstructionEvent" e WHERE e."instructionId"=x.id ORDER BY e.version DESC LIMIT 1) last ON true
 WHERE x."intentId"=intent_id AND (except_id IS NULL OR x.id<>except_id) AND ((x."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED')) OR last.state IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','HELD_PROVIDER_CONFLICT'));
 funds=greatest(0,held-reserved);payable=greatest(0,payable-reserved);RETURN NEXT;
END; $$;

-- A8. Goods stay on the vehicle until a handover to the branch or a reported loss.
CREATE OR REPLACE FUNCTION sandbox_rider_held_returns(rider_id text) RETURNS TABLE(cases integer, weight bigint, volume bigint) LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT c.id)::int,COALESCE(sum(i.qty::bigint*COALESCE(i."weightGramsSnapshot",0)),0)::bigint,COALESCE(sum(i.qty::bigint*COALESCE(i."volumeCm3Snapshot",0)),0)::bigint
 FROM "SandboxReturnCase" c JOIN "OrderItem" i ON i."vendorOrderId"=c."vendorOrderId"
 JOIN LATERAL(SELECT e.kind,e.reason FROM "SandboxReturnEvent" e WHERE e."caseId"=c.id AND e.kind IN ('OPENED','RIDER_HANDED_BACK','RIDER_REPORTED_PROBLEM','ADMIN_RETRY_RETURN') ORDER BY e.version DESC LIMIT 1) last ON true
 WHERE c.origin='CANCELLATION' AND c."riderId"=rider_id AND sandbox_return_state(c.id) NOT LIKE 'CLOSED\_%'
  AND last.kind<>'RIDER_HANDED_BACK' AND last.reason IS DISTINCT FROM 'GOODS_LOST';
$$;

-- A9. Goods that only the branch recorded as handed over get a return case as well.
CREATE OR REPLACE FUNCTION sandbox_return_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
  -- A branch may have recorded its handover without the Rider's own record. Staff then state who holds the goods.
  IF NOT EXISTS(SELECT 1 FROM "SandboxCancellationRelease" r WHERE r."orderId"=NEW."orderId" AND r."cancellationId"=NEW."cancellationId" AND r."createdTransactionId"=txid_current())
   OR NOT EXISTS(SELECT 1 FROM "SandboxCustodyEvent" e WHERE e."vendorOrderId"=child.id AND e."riderId"=NEW."riderId" AND e."riderUserId"=NEW."riderUserId"
    AND ((child.status::text='PICKED_UP' AND e.kind='RIDER_ACKNOWLEDGED') OR (child.status::text='READY' AND e.kind='MERCHANT_DECLARED')))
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

-- A24. At most three payment declarations wait for staff on one statement.
CREATE OR REPLACE FUNCTION sandbox_settlement_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
  -- Each declaration needs its own staff answer, so only a few may wait at once.
  IF (SELECT count(*) FROM sandbox_settlement_open(target.id,'RIDER_DECLARED_PAYMENT'))>=3 THEN RAISE EXCEPTION 'Earlier payments still wait for review' USING ERRCODE='P0001'; END IF;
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

-- A31. NULL must not pass the policy version check.
ALTER TABLE "SandboxReturnCase" ADD CONSTRAINT sandbox_return_case_policy_version CHECK (reason='ORDER_CANCELLED' OR COALESCE("policyVersion">=1,false));

-- A12. Evidence cannot be rewritten or emptied. Deleting single rows stays possible for retention
-- and for the cleanup of synthetic fixtures; production needs a runtime role without DELETE here.
CREATE FUNCTION evidence_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Recorded evidence cannot be rewritten' USING ERRCODE='P0001'; END; $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['AuditLog','DispatchEvent'] LOOP
  EXECUTE format('CREATE TRIGGER evidence_append_only BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION evidence_append_only()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['AuditLog','DispatchEvent','MutationReceipt','OrderItem'] LOOP
  EXECUTE format('CREATE TRIGGER evidence_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION evidence_append_only()',t);
 END LOOP;
END $$;

-- A13. Queries that run inside locked SERIALIZABLE transactions.
CREATE INDEX "DispatchEvent_jobId_action_idx" ON "DispatchEvent"("jobId","action");
CREATE INDEX "SandboxReturnCase_riderId_idx" ON "SandboxReturnCase"("riderId");
CREATE INDEX "SandboxReturnCase_customerId_occurredAt_id_idx" ON "SandboxReturnCase"("customerId","occurredAt","id");
CREATE INDEX "SandboxCustodyEvent_assignmentId_idx" ON "SandboxCustodyEvent"("assignmentId");
CREATE INDEX "MerchantPayment_vendorOrderId_idx" ON "MerchantPayment"("vendorOrderId");
COMMIT;
