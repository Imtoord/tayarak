-- One phone number may hold one customer account and one other account (owner, 18 December 2026): a Rider may also
-- order as a customer with the same number, as with an email (20261215100000_email_per_side). Each side stays unique.
-- DROP reviewed: replaces the one unique index on "User"."phone" with two partial ones; no row or column is removed.
DROP INDEX "User_phone_key";
CREATE UNIQUE INDEX "User_customer_phone_key" ON "User"("phone") WHERE "role" = 'CUSTOMER';
CREATE UNIQUE INDEX "User_worker_phone_key" ON "User"("phone") WHERE "role" <> 'CUSTOMER';
