-- A shop may open and close its own branch, but never reopen one that staff closed.
BEGIN;
ALTER TABLE "VendorBranch" ADD COLUMN "closedByStaff" BOOLEAN NOT NULL DEFAULT false;
-- Until now only staff could close a branch.
UPDATE "VendorBranch" SET "closedByStaff" = true WHERE NOT "isActive";
COMMIT;
