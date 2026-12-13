-- A pharmacy invoice's lines inside the basket (owner decision, 13 December 2026).
--
-- One basket, one order, built across merchants: an ordinary shop, a pharmacy by its code, a restaurant. A cart line
-- today is a catalog product with options and an observed price; a pharmacy's line is a name, a quantity and the
-- pharmacy's own price, and it must never become a catalog product.
--
-- So it gets its own table rather than a nullable productId on CartItem. Catalog lines are untouched: same primary
-- key, same price checks, same stock reservation. Checkout reads both and prices each line from where it came from.
--
-- Stock: a pharmacy line has no catalog product to reserve against, and it must never look free or unpriced. It carries
-- its own unit price, and the checkout's stock step only ever walks catalog lines.
--
-- Rollback (before any row exists): drop "CartInvoiceLine". Nothing else changes.

CREATE TABLE "CartInvoiceLine" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unitPricePiasters" INTEGER NOT NULL,
    "substituteFor" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CartInvoiceLine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CartInvoiceLine_cartId_idx" ON "CartInvoiceLine"("cartId");
CREATE INDEX "CartInvoiceLine_invoiceId_idx" ON "CartInvoiceLine"("invoiceId");

ALTER TABLE "CartInvoiceLine" ADD CONSTRAINT "CartInvoiceLine_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CartInvoiceLine" ADD CONSTRAINT "CartInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "PharmacyInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A line must make sense on its own: a positive quantity and a real price. Zero would make it free by accident.
ALTER TABLE "CartInvoiceLine" ADD CONSTRAINT "CartInvoiceLine_qty_positive" CHECK ("qty" > 0);
ALTER TABLE "CartInvoiceLine" ADD CONSTRAINT "CartInvoiceLine_price_positive" CHECK ("unitPricePiasters" > 0);
