-- Roadmap F5e: account deletion keeps the row as a pseudonym.
-- AlterTable
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMPTZ(3);

-- A deleted account is inactive and holds no phone number.
ALTER TABLE "User" ADD CONSTRAINT "User_deleted_anonymous" CHECK (
  "deletedAt" IS NULL OR (NOT "isActive" AND "phone" = 'deleted:' || "id" AND "displayName" = 'حساب محذوف')
);
