-- Roadmap F5c: request limits held in PostgreSQL, so they hold across API instances and restarts (SEC-06, P1-03).
-- CreateTable
CREATE TABLE "AttemptCounter" (
    "scope" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "until" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AttemptCounter_pkey" PRIMARY KEY ("scope","keyHash")
);

-- CreateIndex
CREATE INDEX "AttemptCounter_until_idx" ON "AttemptCounter"("until");

-- A key is stored only as a lowercase SHA-256 hex digest, and a count is always positive.
ALTER TABLE "AttemptCounter"
  ADD CONSTRAINT "AttemptCounter_values_valid" CHECK (
    "keyHash" ~ '^[0-9a-f]{64}$' AND char_length("scope") BETWEEN 1 AND 64 AND "count" > 0
  );
