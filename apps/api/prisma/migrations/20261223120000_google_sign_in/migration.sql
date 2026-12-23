-- «كمّل بحساب Google» (owner, 23 December 2026): customers and Riders sign in and make an account with Google
-- (docs/production/GOOGLE_SIGN_IN.md). "googleSub" is Google's own fixed ID of the person, never their email. Like the
-- email and the phone, one Google account may open one customer account and one other account.
-- "EmailChallenge"."googleSub" carries it from the Google step to the last sign-up step, on the same one-use ticket.
-- Only adds. Going back: older code ignores both columns; an account made with Google has no password it knows, and
-- gets one through «نسيت كلمة المرور».
ALTER TABLE "User" ADD COLUMN "googleSub" TEXT;
ALTER TABLE "User" ADD CONSTRAINT "User_googleSub_shape" CHECK ("googleSub" IS NULL OR "googleSub" ~ '^[0-9A-Za-z_-]{1,255}$');
CREATE UNIQUE INDEX "User_customer_google_key" ON "User"("googleSub") WHERE "role" = 'CUSTOMER';
CREATE UNIQUE INDEX "User_worker_google_key" ON "User"("googleSub") WHERE "role" <> 'CUSTOMER';
ALTER TABLE "EmailChallenge" ADD COLUMN "googleSub" TEXT;
