-- Additive Phase 2 migration from the verified Phase 1 baseline.
BEGIN;

-- AlterTable
ALTER TABLE "CancellationRequest" ADD COLUMN     "activeOrderId" TEXT,
ADD COLUMN     "requestedById" TEXT,
ADD COLUMN     "snapshot" JSONB,
ADD COLUMN     "statusBefore" "OrderStatus";

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "isSandbox" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "isApproved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stockQuantity" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "VendorOrder" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Cart" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Cart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CartItem" (
    "cartId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "observedUnitPricePiasters" INTEGER NOT NULL,

    CONSTRAINT "CartItem_pkey" PRIMARY KEY ("cartId","productId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Cart_customerId_key" ON "Cart"("customerId");

-- CreateIndex
CREATE INDEX "CartItem_productId_idx" ON "CartItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "CancellationRequest_activeOrderId_key" ON "CancellationRequest"("activeOrderId");

-- AddForeignKey
ALTER TABLE "CancellationRequest" ADD CONSTRAINT "CancellationRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Fail safely on invalid legacy rows rather than silently rewriting their prices.
ALTER TABLE "Product" ADD CONSTRAINT "Product_inventory_valid" CHECK ("pricePiasters" >= 0 AND "stockQuantity" >= 0 AND "version" >= 0);
ALTER TABLE "Cart" ADD CONSTRAINT "Cart_version_valid" CHECK ("version" >= 0);
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_values_valid" CHECK ("qty" > 0 AND "observedUnitPricePiasters" >= 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_values_valid" CHECK ("qty" > 0 AND "unitPricePiasters" >= 0 AND "totalPiasters" = "qty"::bigint * "unitPricePiasters");
ALTER TABLE "CancellationRequest" ADD CONSTRAINT "CancellationRequest_active_order_valid" CHECK ("activeOrderId" IS NULL OR "activeOrderId" = "orderId");

-- Preserve historical line quantities/names/prices even if catalog data changes.
-- A deleted catalog product may still set its optional technical reference to NULL.
CREATE FUNCTION protect_order_item_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."vendorOrderId", NEW."productNameSnapshot", NEW."qty", NEW."unitPricePiasters", NEW."totalPiasters")
     IS DISTINCT FROM ROW(OLD."vendorOrderId", OLD."productNameSnapshot", OLD."qty", OLD."unitPricePiasters", OLD."totalPiasters")
     OR (NEW."productId" IS NOT NULL AND NEW."productId" IS DISTINCT FROM OLD."productId") THEN
    RAISE EXCEPTION 'Order item snapshots are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER order_item_snapshot_immutable BEFORE UPDATE ON "OrderItem"
FOR EACH ROW EXECUTE FUNCTION protect_order_item_snapshot();

COMMIT;
