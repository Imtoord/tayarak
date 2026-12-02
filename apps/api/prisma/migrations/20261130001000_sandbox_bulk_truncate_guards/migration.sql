-- Forward-only integrity repair. Row-level immutable guards do not run for
-- TRUNCATE. Protect existing sandbox evidence/control tables in every schema;
-- no owner/feature-flag exception and no change to ordinary row protocols.
BEGIN;

CREATE FUNCTION sandbox_bulk_truncate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Bulk truncation of protected sandbox table % is disabled', TG_TABLE_NAME USING ERRCODE='P0001';
END;
$$;

DO $$
DECLARE protected_table text;
BEGIN
 FOREACH protected_table IN ARRAY ARRAY[
  'SandboxFundingIntent','SandboxFundingConsent','SandboxFundingTransfer',
  'SandboxFinancialJournal','SandboxFinancialLine','SandboxFundingClaim',
  'SandboxFundingClaimEvent','SandboxFundingAcknowledgement','SandboxFundingConfirmation',
  'SandboxFundingInstruction','SandboxFundingInstructionEvent','SandboxFundingExecutionAttempt',
  'SandboxFundingOutgoingObservation','SandboxFundingOutgoingConflict',
  'SandboxFundingBeneficiaryAcknowledgement','SandboxFinanceMutationFence',
  'SandboxFundingOutgoingReceipt','SandboxFinanceReviewEvent','SandboxCustodyEvent'
 ] LOOP
  EXECUTE format('CREATE TRIGGER sandbox_bulk_truncate_guard BEFORE TRUNCATE ON %I.%I FOR EACH STATEMENT EXECUTE FUNCTION %I.sandbox_bulk_truncate_guard()',current_schema(),protected_table,current_schema());
 END LOOP;
END;
$$;

COMMIT;
