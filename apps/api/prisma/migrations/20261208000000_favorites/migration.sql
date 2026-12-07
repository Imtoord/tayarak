-- Roadmap F10: customer favorites (a product or a shop branch).
CREATE TABLE "Favorite" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "productId" TEXT,
    "branchId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Favorite_customerId_createdAt_id_idx" ON "Favorite"("customerId", "createdAt", "id");
CREATE INDEX "Favorite_productId_idx" ON "Favorite"("productId");
CREATE INDEX "Favorite_branchId_idx" ON "Favorite"("branchId");

ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactly one target per row, and no duplicates per customer.
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_one_target" CHECK (("productId" IS NULL) <> ("branchId" IS NULL));
CREATE UNIQUE INDEX "Favorite_customer_product_key" ON "Favorite"("customerId", "productId") WHERE "productId" IS NOT NULL;
CREATE UNIQUE INDEX "Favorite_customer_branch_key" ON "Favorite"("customerId", "branchId") WHERE "branchId" IS NOT NULL;
