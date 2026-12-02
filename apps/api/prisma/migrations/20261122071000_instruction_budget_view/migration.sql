-- Read projection only: known business-context holds return no spendable budget,
-- while unexpected SQL/permission errors still surface. Writes use the strict function.
CREATE FUNCTION sandbox_instruction_budget_view(intent_id text)
 RETURNS TABLE(flow text,funds bigint,payable bigint,kind text,party_id text,label text,transfer_count integer) LANGUAGE plpgsql AS $$
BEGIN RETURN QUERY SELECT * FROM sandbox_instruction_budget(intent_id); EXCEPTION WHEN raise_exception THEN RETURN; END; $$;
