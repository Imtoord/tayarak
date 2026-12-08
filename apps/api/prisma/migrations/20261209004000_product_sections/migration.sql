-- Phase 3 catalog: a product's menu section and description (both optional, reviewed like the name).
-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "description" TEXT,
ADD COLUMN     "section" TEXT;

-- CreateIndex
CREATE INDEX "Product_branchId_section_name_idx" ON "Product"("branchId", "section", "name");

ALTER TABLE "Product" ADD CONSTRAINT "Product_text_lengths" CHECK (("section" IS NULL OR length("section") BETWEEN 1 AND 60) AND ("description" IS NULL OR length("description") BETWEEN 1 AND 1000));
