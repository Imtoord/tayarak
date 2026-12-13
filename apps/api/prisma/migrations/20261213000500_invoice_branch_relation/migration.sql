-- An invoice's branch is a real branch: the route reads its coordinates and readiness, and a branch cannot be deleted
-- while an invoice still names it.
ALTER TABLE "PharmacyInvoice" ADD CONSTRAINT "PharmacyInvoice_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
