-- «أنواع الأكل» (owner, 19 December 2026): what a shop cooks (مشويات، كشري، بيتزا…), chosen by the shop or staff
-- from a fixed list (apps/api/src/commerce/cuisines.ts), at most three. The customer app filters restaurants by it.
ALTER TABLE "Vendor" ADD COLUMN "cuisines" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_cuisines_count" CHECK (cardinality("cuisines") <= 3);
CREATE INDEX "Vendor_cuisines_idx" ON "Vendor" USING GIN ("cuisines");
