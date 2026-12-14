-- Customers make their own account with a code sent to their email, like Riders (docs/production/CUSTOMER_SIGN_UP.md).
-- DROP reviewed: replaces EmailChallenge_purpose with the same rule plus CUSTOMER_SIGN_UP; no row or column is removed.
ALTER TABLE "EmailChallenge" DROP CONSTRAINT "EmailChallenge_purpose";
ALTER TABLE "EmailChallenge" ADD CONSTRAINT "EmailChallenge_purpose" CHECK ("purpose" IN ('RIDER_SIGN_UP', 'CUSTOMER_SIGN_UP', 'RECOVER'));
