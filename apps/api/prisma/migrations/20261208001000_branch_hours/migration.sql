-- Roadmap F11: weekly opening hours, holidays and temporary closures per branch.
-- A branch without weekly rows keeps today's behaviour: open whenever "isActive".
ALTER TABLE "VendorBranch" ADD COLUMN "hoursVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "BranchHours" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "openMinute" INTEGER NOT NULL,
    "closeMinute" INTEGER NOT NULL,

    CONSTRAINT "BranchHours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchClosure" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMPTZ(3),
    "removedById" TEXT,

    CONSTRAINT "BranchClosure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BranchHours_branchId_weekday_openMinute_key" ON "BranchHours"("branchId", "weekday", "openMinute");

-- CreateIndex
CREATE INDEX "BranchClosure_branchId_endsAt_idx" ON "BranchClosure"("branchId", "endsAt");

-- AddForeignKey
ALTER TABLE "BranchHours" ADD CONSTRAINT "BranchHours_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchClosure" ADD CONSTRAINT "BranchClosure_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "VendorBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "VendorBranch" ADD CONSTRAINT "VendorBranch_hoursVersion_valid" CHECK ("hoursVersion" >= 0);

-- Local Africa/Cairo minutes of the day; an overnight shift is two rows. Closing 1440 is midnight at the day's end.
ALTER TABLE "BranchHours" ADD CONSTRAINT "BranchHours_valid" CHECK (
  "weekday" BETWEEN 0 AND 6 AND "openMinute" >= 0 AND "closeMinute" <= 1440 AND "closeMinute" > "openMinute"
);

ALTER TABLE "BranchClosure" ADD CONSTRAINT "BranchClosure_valid" CHECK (
  "endsAt" > "startsAt" AND char_length("reason") BETWEEN 1 AND 200
  AND (("removedAt" IS NULL) = ("removedById" IS NULL))
);

-- At most three intervals a day, and none overlapping (touching is fine). Replacements run under the branch row's
-- version check, so two writers never interleave; this still refuses a bad row from any other path.
CREATE FUNCTION tayarak_branch_hours_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "BranchHours" h WHERE h."branchId" = NEW."branchId" AND h."weekday" = NEW."weekday" AND h."id" <> NEW."id"
             AND h."openMinute" < NEW."closeMinute" AND NEW."openMinute" < h."closeMinute") THEN
    RAISE EXCEPTION 'Branch opening intervals overlap' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FROM "BranchHours" h WHERE h."branchId" = NEW."branchId" AND h."weekday" = NEW."weekday" AND h."id" <> NEW."id") >= 3 THEN
    RAISE EXCEPTION 'At most three opening intervals a day' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "BranchHours_guard" BEFORE INSERT OR UPDATE ON "BranchHours" FOR EACH ROW EXECUTE FUNCTION tayarak_branch_hours_guard();
