-- Keep the trusted database transaction clock while allowing Prisma to model
-- this as database-generated rather than synthesizing an application timestamp.
-- No stored event or applied migration checksum is rewritten.
ALTER TABLE "SandboxCustodyEvent" ALTER COLUMN "occurredAt" SET DEFAULT transaction_timestamp();
