-- Riders make their own account with a code sent to their email (docs/production/RIDER_SIGN_UP.md). Forward only and
-- additive; the previous API version runs on this schema.
BEGIN;
ALTER TABLE "User" ADD COLUMN "email" TEXT;
ALTER TABLE "User" ADD CONSTRAINT "User_email_check" CHECK ("email" IS NULL OR ("email" = lower("email") AND length("email") BETWEEN 6 AND 254));
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- Like IdentityChallenge, for an address instead of a phone: one code, at most five guesses, then one ticket.
CREATE TABLE "EmailChallenge" (
  "id" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "ticketHash" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "verifiedAt" TIMESTAMPTZ(3),
  "consumedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmailChallenge_purpose" CHECK ("purpose" IN ('RIDER_SIGN_UP', 'RECOVER')),
  CONSTRAINT "EmailChallenge_attempts" CHECK ("attempts" BETWEEN 0 AND 5)
);
CREATE UNIQUE INDEX "EmailChallenge_ticketHash_key" ON "EmailChallenge"("ticketHash");
CREATE INDEX "EmailChallenge_email_createdAt_idx" ON "EmailChallenge"("email", "createdAt");

-- A request sent from the app already has its account, which waits for this decision.
ALTER TABLE "JoinRequest" ADD COLUMN "userId" TEXT;
ALTER TABLE "JoinRequest" ADD COLUMN "email" TEXT;
CREATE UNIQUE INDEX "JoinRequest_userId_key" ON "JoinRequest"("userId");
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
COMMIT;
