-- A shop-funded product discount on a real order (docs/production/PROMOTIONS.md): what the shop gives up on its own
-- part. The Rider pays the shop, and collects from the customer, the goods total minus this.
ALTER TABLE "VendorOrder" ADD COLUMN "shopDiscountPiasters" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "VendorOrder" ADD CONSTRAINT "VendorOrder_shop_discount_valid"
  CHECK ("shopDiscountPiasters" >= 0 AND "shopDiscountPiasters" <= "itemTotalPiasters");
