-- Expanding search (owner, 16 December 2026): an order or a ride goes to the Riders inside a circle that starts at
-- searchStartMeters and grows by searchStepMeters every searchStepSeconds up to searchMaxMeters. Per region and vehicle.
ALTER TABLE "VehiclePolicy" ADD COLUMN "searchStartMeters" INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN "searchStepMeters" INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN "searchStepSeconds" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "searchMaxMeters" INTEGER NOT NULL DEFAULT 15000;
ALTER TABLE "VehiclePolicy" ADD CONSTRAINT "VehiclePolicy_search_check" CHECK ("searchStartMeters" BETWEEN 100 AND 50000 AND "searchStepMeters" BETWEEN 1 AND 50000 AND "searchStepSeconds" BETWEEN 1 AND 600 AND "searchMaxMeters" BETWEEN "searchStartMeters" AND 50000);
