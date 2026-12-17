-- «عروض» tab (owner, 17 December 2026): a shop marks a product as a deal by giving the price it had before the offer,
-- and optionally when the offer ends. Display only: the customer still pays "pricePiasters", and no cart, quote, order,
-- commission or ledger rule reads these columns. See docs/production/OFFERS.md.
ALTER TABLE "Product" ADD COLUMN "wasPricePiasters" INTEGER;
ALTER TABLE "Product" ADD COLUMN "offerEndsAt" TIMESTAMPTZ(3);
-- Whole positive piasters. Whether it is above the price is checked by the API on every edit and again when the offer
-- is listed, so a later price change (a CSV import, say) only hides the offer, never breaks the write.
ALTER TABLE "Product" ADD CONSTRAINT "Product_wasPrice_positive" CHECK ("wasPricePiasters" IS NULL OR "wasPricePiasters" > 0);
-- An end date belongs to an offer.
ALTER TABLE "Product" ADD CONSTRAINT "Product_offerEnds_needs_offer" CHECK ("offerEndsAt" IS NULL OR "wasPricePiasters" IS NOT NULL);
-- The offers list reads only the few products on offer.
CREATE INDEX "Product_offers_idx" ON "Product" ("branchId") WHERE "wasPricePiasters" IS NOT NULL;
