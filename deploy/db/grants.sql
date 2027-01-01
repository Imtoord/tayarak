-- What the API's login (tayarak_app) may do to each table. Run after every migration, as the owner or migrator:
--
--   psql -v ON_ERROR_STOP=1 -d <database> -v app_role=tayarak_app -f deploy/db/grants.sql
--
-- `app_role` defaults to tayarak_app. Safe to run again: it first takes everything away, then gives back exactly this.
--
-- Rules:
--   * SELECT, INSERT and UPDATE on every table, and the sequences.
--   * DELETE only on the tables the code deletes from (sessions, memberships, cart lines, sign-in challenges, the funnel's day-old dedupe hashes and salts,
--     two-step records, saved addresses, favorites, the people a customer books a doctor for and the notices of those bookings, a clinic's second record of one patient, unused expired quotes, staff chat holds being lifted, a product's size and add-on choices, staff bell alerts older than 30 days). Nothing else, so a bug or a stolen login cannot
--     erase orders, money, custody or audit records.
--   * No UPDATE on the append-only evidence, cash ledger and promotion, substitution and referral history tables.
--   * Only SELECT on the retired placeholder tables (MerchantPayment, RiderSettlement, ...).
--   * Never TRUNCATE, TRIGGER or REFERENCES, and nothing on Prisma's migration history.
-- apps/api/test/db-roles.test.mjs checks every table against these rules.

\set ON_ERROR_STOP on
\if :{?app_role}
\else
  \set app_role tayarak_app
\endif

SELECT set_config('tayarak.app_role', :'app_role', false);

-- The block below works on the current schema (public in a deployment). The synthetic finance lab runs it on its own
-- schema when the tests use DB_SESSION_ROLE (apps/api/scripts/owned-finance-schema.mjs).

DO $$
DECLARE
  app text := coalesce(nullif(current_setting('tayarak.app_role', true), ''), 'tayarak_app');
  s text := current_schema();
  deletable text[] := ARRAY['AnythingChatHold', 'AttemptCounter', 'AuthSession', 'BranchHours', 'BranchMembership', 'CartItem', 'ChatHold', 'ClientErrorReport', 'ClinicHours', 'ClinicNotice', 'ClinicPatient', 'CustomerAddress', 'CustomerPerson', 'DeliveryQuote', 'DeviceToken', 'EmailChallenge', 'Favorite', 'FunnelDaySalt', 'FunnelSeen', 'IdentityChallenge', 'MfaRecoveryCode', 'ProductOption', 'ProductOptionGroup', 'RegionMembership', 'RideQuote', 'StaffAlert', 'UserMfa'];
  append_only text[] := ARRAY['AnythingOrderEvent', 'AnythingReceiptImage', 'AnythingRefusal', 'AuditLog', 'CashLedgerAcknowledgement', 'CashLedgerEntry', 'ClinicAppointmentEvent', 'DispatchEvent', 'LiveReturnEvent', 'MutationReceipt', 'OrderPhoto', 'ParcelPhoto', 'PharmacyInvoiceLine', 'RegionBoundaryVersion', 'SubstitutionEvent', 'PromotionEvent', 'ReviewModerationEvent', 'ReviewReport', 'ReferralAlert', 'ReferralEvent', 'RideEvent', 'ShopCommissionAnswer', 'ShopCommissionEntry', 'ShopCommissionRate'];
  -- Early placeholders that no code writes; replaced by the cash ledger (docs/production/LEDGER.md). Read-only until removed.
  retired text[] := ARRAY['DeliveryStop', 'DeliveryTrip', 'MerchantPayment', 'RefundRecord', 'ReturnCase', 'RiderLedgerEntry', 'RiderSettlement'];
  -- Written only by the backup service (below); the API reads them for the staff backup page.
  read_only text[] := ARRAY['BackupRun'];
  name text;
BEGIN
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', s, app);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', s, app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA %I TO %I', s, app);
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO %I', s, app);
  IF to_regclass(format('%I."_prisma_migrations"', s)) IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON %I."_prisma_migrations" FROM %I', s, app);
  END IF;
  FOREACH name IN ARRAY append_only LOOP
    IF to_regclass(format('%I.%I', s, name)) IS NOT NULL THEN EXECUTE format('REVOKE UPDATE ON %I.%I FROM %I', s, name, app); END IF;
  END LOOP;
  FOREACH name IN ARRAY retired LOOP
    IF to_regclass(format('%I.%I', s, name)) IS NOT NULL THEN EXECUTE format('REVOKE INSERT, UPDATE ON %I.%I FROM %I', s, name, app); END IF;
  END LOOP;
  FOREACH name IN ARRAY read_only LOOP
    IF to_regclass(format('%I.%I', s, name)) IS NOT NULL THEN EXECUTE format('REVOKE INSERT, UPDATE ON %I.%I FROM %I', s, name, app); END IF;
  END LOOP;
  FOREACH name IN ARRAY deletable LOOP
    IF to_regclass(format('%I.%I', s, name)) IS NOT NULL THEN EXECUTE format('GRANT DELETE ON %I.%I TO %I', s, name, app); END IF;
  END LOOP;
END $$;

-- Scheduled purges (roadmap F8, apps/api/scripts/retention.mjs). tayarak_retention reads and deletes only what its
-- purges need, and clears only the Rider's position columns and the picture of finished requests' receipt photos and
-- finished parcels' photos (the rows stay; database triggers refuse any other change), and what says who a clinic's old
-- patients were (the visits and their prices stay). It never touches orders, the cash ledger or the audit log.
DO $$
DECLARE
  s text := current_schema();
  name text;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_retention') THEN RETURN; END IF;
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM tayarak_retention', s);
  FOREACH name IN ARRAY ARRAY['ChatMessage', 'ChatRead', 'ChatNotice', 'ChatBlock', 'ChatHold', 'AnythingChatMessage', 'AnythingChatRead', 'AnythingChatBlock', 'AnythingChatHold', 'AnythingOrderNotice', 'PharmacyChatMessage', 'PharmacyChatNotice', 'SupportMessage', 'SupportTicket', 'MutationReceipt', 'IdentityChallenge', 'JoinRequest'] LOOP
    IF to_regclass(format('%I.%I', s, name)) IS NOT NULL THEN EXECUTE format('GRANT SELECT, DELETE ON %I.%I TO tayarak_retention', s, name); END IF;
  END LOOP;
  IF to_regclass(format('%I."Order"', s)) IS NOT NULL THEN EXECUTE format('GRANT SELECT (id, status, "updatedAt") ON %I."Order" TO tayarak_retention', s); END IF;
  IF to_regclass(format('%I."AnythingOrder"', s)) IS NOT NULL THEN EXECUTE format('GRANT SELECT (id, status, "updatedAt") ON %I."AnythingOrder" TO tayarak_retention', s); END IF;
  IF to_regclass(format('%I."Rider"', s)) IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (id, online, "locationAt") ON %I."Rider" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE (latitude, longitude, "locationAt") ON %I."Rider" TO tayarak_retention', s);
  END IF;
  -- Receipt photos (scripts/retention.mjs): the customer's answer and the delivery time decide whether the answer window is over.
  IF to_regclass(format('%I."AnythingOrder"', s)) IS NOT NULL THEN EXECUTE format('GRANT SELECT (id, status, "updatedAt", "receiptAnswer", "deliveredAt") ON %I."AnythingOrder" TO tayarak_retention', s); END IF;
  IF to_regclass(format('%I."AnythingReceiptImage"', s)) IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (id, "anythingOrderId", "bytesDeletedAt") ON %I."AnythingReceiptImage" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE (bytes, "bytesDeletedAt") ON %I."AnythingReceiptImage" TO tayarak_retention', s);
  END IF;
  IF to_regclass(format('%I."ParcelPhoto"', s)) IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (id, "orderId", "bytesDeletedAt") ON %I."ParcelPhoto" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE (bytes, "bytesDeletedAt") ON %I."ParcelPhoto" TO tayarak_retention', s);
  END IF;
  IF to_regclass(format('%I."OrderPhoto"', s)) IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (id, "orderId", "bytesDeletedAt") ON %I."OrderPhoto" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE (bytes, "bytesDeletedAt") ON %I."OrderPhoto" TO tayarak_retention', s);
  END IF;
  -- A closed pharmacy invoice loses its medicines and its note; its number and total stay (PHARMACY_INVOICES.md).
  IF to_regclass(format('%I."PharmacyInvoice"', s)) IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (id, status, "closedAt", "detailsDeletedAt") ON %I."PharmacyInvoice" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE (note, "detailsDeletedAt") ON %I."PharmacyInvoice" TO tayarak_retention', s);
    EXECUTE format('GRANT SELECT, DELETE ON %I."PharmacyInvoiceLine" TO tayarak_retention', s);
  END IF;
  IF to_regclass(format('%I."LiveReturnCase"', s)) IS NOT NULL THEN EXECUTE format('GRANT SELECT ("orderId", state) ON %I."LiveReturnCase" TO tayarak_retention', s); END IF;
  -- Clinic patients (docs/production/CLINICS.md). A change of an appointment signals the queue, which reads these columns.
  IF to_regclass(format('%I."ClinicPatient"', s)) IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (id, "createdAt", "erasedAt") ON %I."ClinicPatient" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE (name, phone, "ownPhone", "birthYear", sex, "personId", "customerId", "erasedAt") ON %I."ClinicPatient" TO tayarak_retention', s);
    EXECUTE format('GRANT SELECT (id, "clinicId", "patientId", day, status, "bookedById") ON %I."ClinicAppointment" TO tayarak_retention', s);
    EXECUTE format('GRANT UPDATE ("bookedById") ON %I."ClinicAppointment" TO tayarak_retention', s);
    EXECUTE format('GRANT SELECT, DELETE ON %I."ClinicNotice" TO tayarak_retention', s);
    EXECUTE format('GRANT SELECT, DELETE ON %I."ClinicComplaint" TO tayarak_retention', s);
  END IF;
  IF to_regclass(format('%I."ServiceHeartbeat"', s)) IS NOT NULL THEN EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I."ServiceHeartbeat" TO tayarak_retention', s); END IF;
END $$;

-- The backup service (deploy/backup/backup.sh) records each base backup and restore drill. tayarak_backup may insert
-- into "BackupRun" and do nothing else in the schema: no SELECT, no UPDATE, no other table. setup.sh gives it CONNECT.
DO $$
DECLARE
  s text := current_schema();
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_backup') THEN RETURN; END IF;
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM tayarak_backup', s);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM tayarak_backup', s);
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO tayarak_backup', s);
  IF to_regclass(format('%I."BackupRun"', s)) IS NOT NULL THEN EXECUTE format('GRANT INSERT ON %I."BackupRun" TO tayarak_backup', s); END IF;
END $$;
