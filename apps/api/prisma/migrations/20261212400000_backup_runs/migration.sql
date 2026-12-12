-- F13.14: what the backup service did, for the staff backup page. Written only by tayarak_backup (INSERT only,
-- deploy/db/grants.sql); the API's login may only read it. Times, sizes and durations: never a path or a secret.
-- Rollback: remove the table "BackupRun" (nothing references it).
CREATE TABLE "BackupRun" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "kind" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "name" TEXT,
    "bytes" BIGINT,
    "seconds" INTEGER,
    "offsite" BOOLEAN NOT NULL DEFAULT false,
    "detail" JSONB,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BackupRun_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BackupRun_kind_check" CHECK ("kind" IN ('BASE_BACKUP', 'RESTORE_DRILL')),
    CONSTRAINT "BackupRun_name_check" CHECK ("name" IS NULL OR "name" ~ '^[0-9]{8}T[0-9]{6}Z$'),
    CONSTRAINT "BackupRun_numbers_check" CHECK (("bytes" IS NULL OR "bytes" >= 0) AND ("seconds" IS NULL OR "seconds" >= 0)),
    CONSTRAINT "BackupRun_detail_check" CHECK ("detail" IS NULL OR (jsonb_typeof("detail") = 'object' AND octet_length("detail"::text) <= 2000))
);

-- One row per event: a status file inserted twice (retry after a lost answer) is ignored.
CREATE UNIQUE INDEX "BackupRun_kind_at_key" ON "BackupRun"("kind", "at");
