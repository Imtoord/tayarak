-- Measured with 60,000 products and 30,000 orders: the search, the staff overview and the staff
-- order list read whole tables each time.
BEGIN;
-- Kept by the database itself, so no code can forget to update it.
ALTER TABLE "Product" ADD COLUMN "searchName" TEXT GENERATED ALWAYS AS (tayarak_search_form("name")) STORED;
CREATE INDEX "Product_waiting_review_idx" ON "Product"("branchId") WHERE NOT "isApproved";
CREATE INDEX "Order_regionId_createdAt_id_idx" ON "Order"("regionId", "createdAt", "id");
COMMIT;
