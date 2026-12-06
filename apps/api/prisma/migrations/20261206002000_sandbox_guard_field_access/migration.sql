-- Fix for 20261206001000: PL/pgSQL plans a whole IF condition at once, so reading NEW."isSandbox" failed on the
-- Sandbox tables, which have no such column, even behind TG_TABLE_NAME = 'Order' AND …. Only Order reads it now.
CREATE OR REPLACE FUNCTION tayarak_sandbox_row_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Order' THEN
    IF NOT NEW."isSandbox" THEN RETURN NEW; END IF;
  END IF;
  IF NOT tayarak_sandbox_database() THEN
    RAISE EXCEPTION 'Sandbox rows are allowed only in a _test database' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END; $$;
