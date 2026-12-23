-- A recovery code belongs to the account whose email received it. A number may hold a customer account and a
-- Rider/shop account (20261218100000_phone_per_side), so the number alone no longer says whose password may change.
-- "userId" stays for a signed-in person's own codes ("IdentityChallenge_account").
ALTER TABLE "IdentityChallenge" ADD COLUMN "forUserId" TEXT;
ALTER TABLE "IdentityChallenge" ADD CONSTRAINT "IdentityChallenge_forUserId_fkey" FOREIGN KEY ("forUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IdentityChallenge" ADD CONSTRAINT "IdentityChallenge_for_account" CHECK ("forUserId" IS NULL OR "purpose" = 'RECOVER');
