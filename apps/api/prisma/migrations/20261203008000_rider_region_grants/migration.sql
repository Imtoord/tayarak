-- A Rider who changed region before account administration existed kept the old region's grant, so the old
-- administrator could manage the account and the new one could not. The Rider profile decides.
BEGIN;
DELETE FROM "RegionMembership" m USING "Rider" r WHERE m."userId" = r."userId" AND m."regionId" <> r."regionId";
INSERT INTO "RegionMembership" ("userId", "regionId") SELECT r."userId", r."regionId" FROM "Rider" r ON CONFLICT DO NOTHING;
COMMIT;
