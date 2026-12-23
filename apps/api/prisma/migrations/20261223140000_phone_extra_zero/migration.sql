-- Before 23 December 2026 a phone typed as +20 010 1234 5678 was stored with the extra 0 (+2001012345678). Every route
-- now reads that as +201012345678, so an account stored the old way would no longer be found. This puts such numbers in
-- the one form. A number stays as it is when another account of the same side (customer, or any other role) already has
-- the right form: which of the two is the person's is for staff to say, and both can still recover by email.
UPDATE "User" AS typed SET "phone" = '+20' || substr(typed."phone", 5)
WHERE typed."phone" ~ '^\+2001[0125][0-9]{8}$'
  AND NOT EXISTS (SELECT 1 FROM "User" AS other WHERE other."phone" = '+20' || substr(typed."phone", 5) AND (other."role" = 'CUSTOMER') = (typed."role" = 'CUSTOMER'));
