-- Phone verification, account recovery, account activation and two-step sign-in.
-- Forward only and additive. Codes, tickets and recovery codes are stored hashed; a
-- TOTP secret is stored encrypted with a key that is never in the database.
BEGIN;
CREATE TYPE "IdentityPurpose" AS ENUM ('SIGN_UP', 'RECOVER', 'CHANGE_PHONE', 'SETUP', 'MFA_LOGIN');

-- When the person last chose their own password. Accounts made before this column chose one at creation.
ALTER TABLE "User" ADD COLUMN "passwordSetAt" TIMESTAMPTZ(3);
UPDATE "User" SET "passwordSetAt" = "createdAt";
ALTER TABLE "User" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD CONSTRAINT "User_version_nonnegative" CHECK ("version" >= 0);
-- Set only when this session passed the second step.
ALTER TABLE "AuthSession" ADD COLUMN "mfaAt" TIMESTAMPTZ(3);

CREATE TABLE "IdentityChallenge" (
  "id" TEXT NOT NULL,
  "purpose" "IdentityPurpose" NOT NULL,
  "phone" TEXT NOT NULL,
  "userId" TEXT,
  "codeHash" TEXT,
  "ticketHash" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "verifiedAt" TIMESTAMPTZ(3),
  "consumedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IdentityChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IdentityChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "IdentityChallenge_attempts_bounded" CHECK ("attempts" BETWEEN 0 AND 5),
  CONSTRAINT "IdentityChallenge_hashes" CHECK (("codeHash" IS NULL OR "codeHash" ~ '^[a-f0-9]{64}$') AND ("ticketHash" IS NULL OR "ticketHash" ~ '^[a-f0-9]{64}$') AND COALESCE("codeHash", "ticketHash") IS NOT NULL),
  CONSTRAINT "IdentityChallenge_account" CHECK (("purpose" IN ('SIGN_UP', 'RECOVER')) = ("userId" IS NULL)),
  CONSTRAINT "IdentityChallenge_window" CHECK ("expiresAt" > "createdAt")
);
CREATE UNIQUE INDEX "IdentityChallenge_ticketHash_key" ON "IdentityChallenge"("ticketHash");
CREATE INDEX "IdentityChallenge_phone_createdAt_idx" ON "IdentityChallenge"("phone", "createdAt");
CREATE INDEX "IdentityChallenge_userId_purpose_createdAt_idx" ON "IdentityChallenge"("userId", "purpose", "createdAt");

CREATE TABLE "UserMfa" (
  "userId" TEXT NOT NULL,
  "secretBox" TEXT NOT NULL,
  "enabledAt" TIMESTAMPTZ(3),
  "lastStep" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserMfa_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "UserMfa_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "UserMfa_lastStep_nonnegative" CHECK ("lastStep" >= 0)
);

CREATE TABLE "MfaRecoveryCode" (
  "codeHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "usedAt" TIMESTAMPTZ(3),
  CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("codeHash"),
  CONSTRAINT "MfaRecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserMfa"("userId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MfaRecoveryCode_hash" CHECK ("codeHash" ~ '^[a-f0-9]{64}$')
);
CREATE INDEX "MfaRecoveryCode_userId_idx" ON "MfaRecoveryCode"("userId");
-- Account lists filter by role and page by id.
CREATE INDEX "User_role_id_idx" ON "User"("role", "id");
COMMIT;
