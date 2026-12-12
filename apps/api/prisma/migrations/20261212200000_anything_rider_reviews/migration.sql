-- Order anything (docs/production/ANYTHING_ORDERS.md): the customer may rate the Rider of a delivered request.
-- A review now belongs to exactly one delivered thing: an Order (shop order, ride, parcel) or an AnythingOrder.
-- AlterTable
ALTER TABLE "Review" ALTER COLUMN "orderId" DROP NOT NULL,
ADD COLUMN     "anythingOrderId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Review_anythingOrderId_kind_subjectId_key" ON "Review"("anythingOrderId", "kind", "subjectId");

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_anythingOrderId_fkey" FOREIGN KEY ("anythingOrderId") REFERENCES "AnythingOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Exactly one source, and an order-anything request has no shop to rate: only its Rider.
ALTER TABLE "Review" ADD CONSTRAINT "Review_one_source" CHECK (
  ("orderId" IS NULL) <> ("anythingOrderId" IS NULL) AND ("anythingOrderId" IS NULL OR "kind" = 'RIDER')
);
