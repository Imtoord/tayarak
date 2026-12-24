-- The pictures of a Rider's face go with the account (docs/production/PRIVACY.md). The service now takes them down when an
-- account is deleted or a sign-up is declined; this does it once for the accounts that were closed before.
UPDATE "RiderPhoto" AS p
   SET "status" = 'REMOVED', "bytes" = NULL, "removedById" = u."id", "removedAt" = now(), "removeReason" = 'Account closed'
  FROM "Rider" AS r JOIN "User" AS u ON u."id" = r."userId"
 WHERE p."riderId" = r."id" AND p."status" IN ('PENDING', 'APPROVED') AND (u."deletedAt" IS NOT NULL OR u."phone" LIKE 'declined:%');
