-- Places a customer receives orders at, and a search form of Arabic names. Additive only.
BEGIN;
CREATE TABLE "CustomerAddress" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "latitude" DECIMAL(10,7) NOT NULL,
  "longitude" DECIMAL(10,7) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerAddress_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerAddress_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CustomerAddress_values" CHECK (char_length("label") BETWEEN 1 AND 40 AND char_length("details") BETWEEN 1 AND 400 AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180 AND "version" >= 0)
);
CREATE INDEX "CustomerAddress_customerId_lastUsedAt_id_idx" ON "CustomerAddress"("customerId", "lastUsedAt", "id");
-- People type قهوه for قهوة and اكل for أكل. Both sides of a search go through this.
CREATE FUNCTION tayarak_search_form(value TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT translate(lower(value), 'أإآٱةىؤئـًٌٍَُِّْ', 'ااااهيوي')
$$;
COMMIT;
