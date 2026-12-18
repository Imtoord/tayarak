-- A real shop order goes to the Riders only after its shops accepted it (owner, 16 December 2026). The job records
-- when its search may start, so the retry window and the staff bell count from the shop's acceptance.
ALTER TABLE "DispatchJob" ADD COLUMN "searchFrom" TIMESTAMPTZ(3);
