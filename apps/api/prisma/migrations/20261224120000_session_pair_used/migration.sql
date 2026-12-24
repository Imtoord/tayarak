-- When a phone app first used its newest pair of tokens; empty until then. The answer that carried the pair may never have
-- reached the phone (a weak network), so until that first use the refresh token before it may be exchanged again
-- (apps/api/src/identity/identity.ts, refresh). Sessions that renewed before this column count as used.
ALTER TABLE "AuthSession" ADD COLUMN "pairUsedAt" TIMESTAMPTZ(3);
UPDATE "AuthSession" SET "pairUsedAt" = "lastSeenAt" WHERE "previousRefreshHash" IS NOT NULL;
