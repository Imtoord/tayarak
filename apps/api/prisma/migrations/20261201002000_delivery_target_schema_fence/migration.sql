-- Forward-only: bind the actual target table, not just the session search path.
BEGIN;
CREATE FUNCTION sandbox_delivery_target_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_SCHEMA IS DISTINCT FROM current_schema() OR NOT sandbox_custody_owned_schema()
 THEN RAISE EXCEPTION 'Delivery declaration target must match the owned schema' USING ERRCODE='P0001'; END IF;
 RETURN NEW;
END; $$;
-- BEFORE triggers run by name. Reject foreign targets before native reads,
-- technical fences, audit or foreign-key inspection in the existing36 protocol.
CREATE TRIGGER a_sandbox_delivery_target_scope BEFORE INSERT ON "SandboxDeliveryDeclaration"
 FOR EACH ROW EXECUTE FUNCTION sandbox_delivery_target_scope_guard();
COMMIT;
