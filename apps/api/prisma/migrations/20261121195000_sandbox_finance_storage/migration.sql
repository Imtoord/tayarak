-- CreateTable
CREATE TABLE "SandboxFundingIntent" (
    "id" TEXT NOT NULL,
    "vendorOrderId" TEXT NOT NULL,
    "orderVersion" INTEGER NOT NULL,
    "expectedPiasters" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "mode" TEXT NOT NULL,
    "isSandbox" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxFundingIntent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SandboxFundingTransfer" (
    "id" TEXT NOT NULL,
    "intentId" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "amountPiasters" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "isSandbox" BOOLEAN NOT NULL DEFAULT true,
    "state" TEXT NOT NULL DEFAULT 'VERIFIED',
    "verificationMethod" TEXT NOT NULL,
    "verificationReference" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxFundingTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SandboxFinancialJournal" (
    "id" TEXT NOT NULL,
    "intentId" TEXT NOT NULL,
    "transferId" TEXT,
    "reversalOfId" TEXT,
    "createdTransactionId" BIGINT NOT NULL DEFAULT txid_current(),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxFinancialJournal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SandboxFinancialLine" (
    "id" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "book" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "amountPiasters" INTEGER NOT NULL,

    CONSTRAINT "SandboxFinancialLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SandboxFundingIntent_vendorOrderId_key" ON "SandboxFundingIntent"("vendorOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "SandboxFundingTransfer_verificationReference_key" ON "SandboxFundingTransfer"("verificationReference");

-- CreateIndex
CREATE INDEX "SandboxFundingTransfer_intentId_recordedAt_idx" ON "SandboxFundingTransfer"("intentId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SandboxFinancialJournal_transferId_key" ON "SandboxFinancialJournal"("transferId");

-- CreateIndex
CREATE UNIQUE INDEX "SandboxFinancialJournal_reversalOfId_key" ON "SandboxFinancialJournal"("reversalOfId");

-- CreateIndex
CREATE INDEX "SandboxFinancialJournal_intentId_createdAt_idx" ON "SandboxFinancialJournal"("intentId", "createdAt");

-- CreateIndex
CREATE INDEX "SandboxFinancialLine_journalId_idx" ON "SandboxFinancialLine"("journalId");

-- AddForeignKey
ALTER TABLE "SandboxFundingIntent" ADD CONSTRAINT "SandboxFundingIntent_vendorOrderId_fkey" FOREIGN KEY ("vendorOrderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingIntent" ADD CONSTRAINT "SandboxFundingIntent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingTransfer" ADD CONSTRAINT "SandboxFundingTransfer_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "SandboxFundingIntent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFundingTransfer" ADD CONSTRAINT "SandboxFundingTransfer_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFinancialJournal" ADD CONSTRAINT "SandboxFinancialJournal_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "SandboxFundingIntent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFinancialJournal" ADD CONSTRAINT "SandboxFinancialJournal_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "SandboxFundingTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SandboxFinancialJournal" ADD CONSTRAINT "SandboxFinancialJournal_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "SandboxFinancialJournal"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "SandboxFinancialLine" ADD CONSTRAINT "SandboxFinancialLine_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "SandboxFinancialJournal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No live financial writes. Append-only sandbox foundations, no API exposed.
ALTER TABLE "SandboxFundingIntent" ADD CONSTRAINT "sandbox_intent_values" CHECK (
 "isSandbox" AND "currency"='EGP' AND "expectedPiasters">=0 AND "orderVersion">=0 AND
 "mode" IN ('RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER'));
ALTER TABLE "SandboxFundingTransfer" ADD CONSTRAINT "sandbox_transfer_values" CHECK (
 "isSandbox" AND "currency"='EGP' AND "amountPiasters">0 AND "state"='VERIFIED' AND
 "verificationMethod" IN ('SANDBOX_PROVIDER','AUDITED_MERCHANT','AUDITED_FINANCE') AND
 length("verificationReference") BETWEEN 1 AND 128 AND "verificationReference"=btrim("verificationReference"));
ALTER TABLE "SandboxFinancialJournal" ADD CONSTRAINT "sandbox_journal_origin" CHECK (("transferId" IS NULL) <> ("reversalOfId" IS NULL));
ALTER TABLE "SandboxFinancialLine" ADD CONSTRAINT "sandbox_line_values" CHECK (
 "book" IN ('PLATFORM','EXTERNAL_MEMO') AND "side" IN ('DEBIT','CREDIT') AND "amountPiasters">0);

CREATE FUNCTION sandbox_finance_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Sandbox financial history is append only'; END; $$;
CREATE TRIGGER sandbox_intent_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingIntent" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE TRIGGER sandbox_transfer_immutable BEFORE UPDATE OR DELETE ON "SandboxFundingTransfer" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE TRIGGER sandbox_journal_immutable BEFORE UPDATE OR DELETE ON "SandboxFinancialJournal" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();
CREATE TRIGGER sandbox_line_immutable BEFORE UPDATE OR DELETE ON "SandboxFinancialLine" FOR EACH ROW EXECUTE FUNCTION sandbox_finance_immutable();

CREATE FUNCTION sandbox_intent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snapshot record;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 SELECT v."itemTotalPiasters",o."version",o."isSandbox",vndr."category",o."regionId" AS parent_region,b."regionId" AS branch_region INTO snapshot
 FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" vndr ON vndr.id=b."vendorId"
 WHERE v.id=NEW."vendorOrderId" FOR UPDATE OF o;
 IF NOT FOUND OR NOT snapshot."isSandbox" OR snapshot."category"='PHARMACY' OR snapshot.parent_region<>snapshot.branch_region OR snapshot."itemTotalPiasters"<>NEW."expectedPiasters" OR snapshot.version<>NEW."orderVersion" THEN
  RAISE EXCEPTION 'Sandbox immutable goods snapshot required';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_intent_guard BEFORE INSERT ON "SandboxFundingIntent" FOR EACH ROW EXECUTE FUNCTION sandbox_intent_guard();

CREATE FUNCTION sandbox_transfer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE intent record; a bigint; d bigint; c bigint; pm bigint; pr bigint; cr bigint;
BEGIN
 IF right(current_database(),5)<>'_test' THEN RAISE EXCEPTION 'Dedicated test database required'; END IF;
 SELECT i.* INTO intent FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
 WHERE i.id=NEW."intentId" AND o."isSandbox" FOR UPDATE OF o,i;
 IF NOT FOUND OR NEW.currency<>intent.currency OR NOT NEW."isSandbox" THEN RAISE EXCEPTION 'Sandbox funding intent required'; END IF;
 IF NOT (
 (intent.mode='RIDER_COD' AND NEW.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER')) OR
 (intent.mode='CUSTOMER_DIRECT' AND NEW.flow='CUSTOMER_TO_MERCHANT') OR
 (intent.mode='PLATFORM_MERCHANT' AND NEW.flow IN ('CUSTOMER_TO_PLATFORM','PLATFORM_TO_MERCHANT')) OR
 (intent.mode='PLATFORM_RIDER' AND NEW.flow IN ('CUSTOMER_TO_PLATFORM','RIDER_TO_MERCHANT','PLATFORM_TO_RIDER'))
 ) THEN RAISE EXCEPTION 'Conflicting funding direction'; END IF;
 IF NEW."verificationMethod"='AUDITED_MERCHANT' AND NEW.flow NOT IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT') THEN RAISE EXCEPTION 'Merchant cannot verify platform funds'; END IF;
 WITH facts AS (SELECT flow,"amountPiasters" AS amount FROM "SandboxFundingTransfer" WHERE "intentId"=NEW."intentId" UNION ALL SELECT NEW.flow,NEW."amountPiasters")
 SELECT coalesce(sum(amount) FILTER(WHERE flow='RIDER_TO_MERCHANT'),0),coalesce(sum(amount) FILTER(WHERE flow='CUSTOMER_TO_MERCHANT'),0),coalesce(sum(amount) FILTER(WHERE flow='CUSTOMER_TO_PLATFORM'),0),coalesce(sum(amount) FILTER(WHERE flow='PLATFORM_TO_MERCHANT'),0),coalesce(sum(amount) FILTER(WHERE flow='PLATFORM_TO_RIDER'),0),coalesce(sum(amount) FILTER(WHERE flow='CUSTOMER_TO_RIDER'),0)
 INTO a,d,c,pm,pr,cr FROM facts;
 IF a+d+pm>intent."expectedPiasters" OR c>intent."expectedPiasters" OR pr+cr>a OR pm+pr>c THEN RAISE EXCEPTION 'Overpayment or unfunded reimbursement/payout'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_transfer_guard BEFORE INSERT ON "SandboxFundingTransfer" FOR EACH ROW EXECUTE FUNCTION sandbox_transfer_guard();

CREATE FUNCTION sandbox_journal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."createdTransactionId"<>txid_current() THEN RAISE EXCEPTION 'Current transaction required'; END IF;
 IF NEW."transferId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "SandboxFundingTransfer" WHERE id=NEW."transferId" AND "intentId"=NEW."intentId") THEN RAISE EXCEPTION 'Transfer intent mismatch'; END IF;
 IF NEW."reversalOfId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE id=NEW."reversalOfId" AND "intentId"=NEW."intentId" AND "reversalOfId" IS NULL) THEN RAISE EXCEPTION 'Original journal intent required'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_journal_guard BEFORE INSERT ON "SandboxFinancialJournal" FOR EACH ROW EXECUTE FUNCTION sandbox_journal_guard();
CREATE FUNCTION sandbox_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE id=NEW."journalId" AND "createdTransactionId"=txid_current()) THEN RAISE EXCEPTION 'Lines must be posted with their immutable header'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_line_guard BEFORE INSERT ON "SandboxFinancialLine" FOR EACH ROW EXECUTE FUNCTION sandbox_line_guard();

CREATE FUNCTION sandbox_journal_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE jid text; header record; payment record; expected jsonb;
BEGIN
 IF TG_TABLE_NAME='SandboxFinancialJournal' THEN jid=NEW.id; ELSE jid=NEW."journalId"; END IF;
 SELECT * INTO header FROM "SandboxFinancialJournal" WHERE id=jid;
 IF NOT FOUND OR (SELECT count(*) FROM "SandboxFinancialLine" WHERE "journalId"=jid)<2 OR EXISTS(SELECT book FROM "SandboxFinancialLine" WHERE "journalId"=jid GROUP BY book HAVING sum(CASE WHEN side='DEBIT' THEN "amountPiasters"::bigint ELSE -"amountPiasters"::bigint END)<>0) THEN RAISE EXCEPTION 'Journal must balance independently by book'; END IF;
 IF header."reversalOfId" IS NOT NULL THEN
  IF EXISTS(
   (SELECT book,account,side,"amountPiasters" FROM "SandboxFinancialLine" WHERE "journalId"=jid EXCEPT ALL SELECT book,account,CASE WHEN side='DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END,"amountPiasters" FROM "SandboxFinancialLine" WHERE "journalId"=header."reversalOfId")
   UNION ALL
   (SELECT book,account,CASE WHEN side='DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END,"amountPiasters" FROM "SandboxFinancialLine" WHERE "journalId"=header."reversalOfId" EXCEPT ALL SELECT book,account,side,"amountPiasters" FROM "SandboxFinancialLine" WHERE "journalId"=jid)
  ) THEN RAISE EXCEPTION 'Reversal must exactly compensate original entries'; END IF;
  RETURN NULL;
 END IF;
 SELECT * INTO payment FROM "SandboxFundingTransfer" WHERE id=header."transferId";
 expected=CASE payment.flow
 WHEN 'RIDER_TO_MERCHANT' THEN '[["EXTERNAL_MEMO","MERCHANT_GOODS_RECEIPTS","DEBIT"],["EXTERNAL_MEMO","RIDER_ADVANCES","CREDIT"]]'::jsonb
 WHEN 'CUSTOMER_TO_MERCHANT' THEN '[["EXTERNAL_MEMO","MERCHANT_GOODS_RECEIPTS","DEBIT"],["EXTERNAL_MEMO","CUSTOMER_DIRECT_GOODS","CREDIT"]]'::jsonb
 WHEN 'CUSTOMER_TO_RIDER' THEN '[["EXTERNAL_MEMO","RIDER_ADVANCES","DEBIT"],["EXTERNAL_MEMO","CUSTOMER_GOODS_REIMBURSEMENTS","CREDIT"]]'::jsonb
 WHEN 'CUSTOMER_TO_PLATFORM' THEN '[["PLATFORM","SANDBOX_PSP_CLEARING","DEBIT"],["PLATFORM","GOODS_FUNDS_HELD","CREDIT"]]'::jsonb
 WHEN 'PLATFORM_TO_MERCHANT' THEN '[["PLATFORM","GOODS_FUNDS_HELD","DEBIT"],["PLATFORM","SANDBOX_PSP_CLEARING","CREDIT"],["EXTERNAL_MEMO","MERCHANT_GOODS_RECEIPTS","DEBIT"],["EXTERNAL_MEMO","PLATFORM_GOODS_SETTLED","CREDIT"]]'::jsonb
 WHEN 'PLATFORM_TO_RIDER' THEN '[["PLATFORM","GOODS_FUNDS_HELD","DEBIT"],["PLATFORM","SANDBOX_PSP_CLEARING","CREDIT"],["EXTERNAL_MEMO","RIDER_ADVANCES","DEBIT"],["EXTERNAL_MEMO","PLATFORM_RIDER_REIMBURSEMENTS","CREDIT"]]'::jsonb
 END;
 IF expected IS NULL OR EXISTS(
  (SELECT book,account,side,"amountPiasters" FROM "SandboxFinancialLine" WHERE "journalId"=jid EXCEPT ALL SELECT v->>0,v->>1,v->>2,payment."amountPiasters" FROM jsonb_array_elements(expected) v)
  UNION ALL
  (SELECT v->>0,v->>1,v->>2,payment."amountPiasters" FROM jsonb_array_elements(expected) v EXCEPT ALL SELECT book,account,side,"amountPiasters" FROM "SandboxFinancialLine" WHERE "journalId"=jid)
 ) THEN RAISE EXCEPTION 'Journal must match verified transfer and funding accounts'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_header_balance AFTER INSERT ON "SandboxFinancialJournal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_journal_balance();
CREATE CONSTRAINT TRIGGER sandbox_line_balance AFTER INSERT ON "SandboxFinancialLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_journal_balance();
CREATE FUNCTION sandbox_transfer_journal_required() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "transferId"=NEW.id AND "intentId"=NEW."intentId") THEN RAISE EXCEPTION 'Verified transfer requires an atomic journal'; END IF;
 RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER sandbox_transfer_journal_required AFTER INSERT ON "SandboxFundingTransfer" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sandbox_transfer_journal_required();
