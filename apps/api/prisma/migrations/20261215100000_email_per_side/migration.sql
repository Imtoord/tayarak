-- One email may hold one customer account and one Rider account (owner, 15 December 2026): a Rider may also order as a
-- customer. Each side stays unique on its own.
-- DROP reviewed: replaces the one unique index on "User"."email" with two partial ones; no row or column is removed.
DROP INDEX "User_email_key";
CREATE UNIQUE INDEX "User_customer_email_key" ON "User"("email") WHERE "role" = 'CUSTOMER';
CREATE UNIQUE INDEX "User_worker_email_key" ON "User"("email") WHERE "role" <> 'CUSTOMER';
