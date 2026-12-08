-- Real-order returns after delivery (docs/production/LIVE_COD.md, "Returns after delivery").
-- New tables only; no existing row changes. No money row is written by this feature (owner decision D4).
-- AlterTable
ALTER TABLE "Product" DROP COLUMN "searchName";

-- CreateTable
CREATE TABLE "LiveReturnCase" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "vendorOrderId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "items" JSONB NOT NULL,
    "goodsPiasters" INTEGER NOT NULL,
    "windowHours" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LiveReturnCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveReturnEvent" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "note" TEXT,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveReturnEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LiveReturnCase_orderId_idx" ON "LiveReturnCase"("orderId");

-- CreateIndex
CREATE INDEX "LiveReturnCase_vendorOrderId_state_idx" ON "LiveReturnCase"("vendorOrderId", "state");

-- CreateIndex
CREATE INDEX "LiveReturnCase_regionId_state_createdAt_idx" ON "LiveReturnCase"("regionId", "state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LiveReturnEvent_caseId_version_key" ON "LiveReturnEvent"("caseId", "version");

-- AddForeignKey
ALTER TABLE "LiveReturnCase" ADD CONSTRAINT "LiveReturnCase_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LiveReturnCase" ADD CONSTRAINT "LiveReturnCase_vendorOrderId_fkey" FOREIGN KEY ("vendorOrderId") REFERENCES "VendorOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LiveReturnCase" ADD CONSTRAINT "LiveReturnCase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LiveReturnEvent" ADD CONSTRAINT "LiveReturnEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "LiveReturnCase"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LiveReturnEvent" ADD CONSTRAINT "LiveReturnEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- The database keeps the rules even against a direct write.
ALTER TABLE "LiveReturnCase" ADD CONSTRAINT "LiveReturnCase_state_check" CHECK ("state" IN ('REQUESTED', 'APPROVED', 'REFUSED', 'RECEIVED'));
ALTER TABLE "LiveReturnCase" ADD CONSTRAINT "LiveReturnCase_reason_check" CHECK ("reason" IN ('DAMAGED', 'WRONG_ITEM', 'EXPIRED', 'NOT_AS_DESCRIBED', 'OTHER'));
ALTER TABLE "LiveReturnCase" ADD CONSTRAINT "LiveReturnCase_amounts_check" CHECK ("goodsPiasters" > 0 AND "windowHours" BETWEEN 1 AND 720 AND "version" >= 1 AND jsonb_typeof("items") = 'array' AND jsonb_array_length("items") BETWEEN 1 AND 200);
ALTER TABLE "LiveReturnEvent" ADD CONSTRAINT "LiveReturnEvent_state_check" CHECK ("state" IN ('REQUESTED', 'APPROVED', 'REFUSED', 'RECEIVED') AND "version" >= 1);
-- At most one open return per shop part.
CREATE UNIQUE INDEX "LiveReturnCase_one_open_per_vendor_order" ON "LiveReturnCase"("vendorOrderId") WHERE "state" IN ('REQUESTED', 'APPROVED');

-- A case only moves forward: REQUESTED -> APPROVED | REFUSED, APPROVED -> RECEIVED. Its parties and goods never change.
CREATE FUNCTION live_return_case_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."orderId" <> OLD."orderId" OR NEW."vendorOrderId" <> OLD."vendorOrderId" OR NEW."customerId" <> OLD."customerId" OR NEW."regionId" <> OLD."regionId"
     OR NEW."items" <> OLD."items" OR NEW."goodsPiasters" <> OLD."goodsPiasters" OR NEW."reason" <> OLD."reason" OR NEW."windowHours" <> OLD."windowHours" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'A return case keeps its order, parties and goods' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((OLD."state" = 'REQUESTED' AND NEW."state" IN ('APPROVED', 'REFUSED')) OR (OLD."state" = 'APPROVED' AND NEW."state" = 'RECEIVED')) OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Invalid return case step from % to %', OLD."state", NEW."state" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER live_return_case_guard BEFORE UPDATE ON "LiveReturnCase" FOR EACH ROW EXECUTE FUNCTION live_return_case_guard();
CREATE TRIGGER live_return_case_no_delete BEFORE DELETE ON "LiveReturnCase" FOR EACH ROW EXECUTE FUNCTION evidence_append_only();
CREATE TRIGGER live_return_case_no_truncate BEFORE TRUNCATE ON "LiveReturnCase" FOR EACH STATEMENT EXECUTE FUNCTION evidence_append_only();
CREATE TRIGGER evidence_append_only BEFORE UPDATE OR DELETE ON "LiveReturnEvent" FOR EACH ROW EXECUTE FUNCTION evidence_append_only();
CREATE TRIGGER evidence_no_truncate BEFORE TRUNCATE ON "LiveReturnEvent" FOR EACH STATEMENT EXECUTE FUNCTION evidence_append_only();
