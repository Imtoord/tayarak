-- Roadmap F4/F13.8: optional service-region boundary (GeoJSON in jsonb, bounding box beside it) with an append-only history.
-- No boundary is loaded here: the real one is an owner decision (D3). A region without one behaves exactly as before.
ALTER TABLE "Region"
  ADD COLUMN "boundary" JSONB,
  ADD COLUMN "boundaryMinLng" DOUBLE PRECISION,
  ADD COLUMN "boundaryMinLat" DOUBLE PRECISION,
  ADD COLUMN "boundaryMaxLng" DOUBLE PRECISION,
  ADD COLUMN "boundaryMaxLat" DOUBLE PRECISION,
  ADD COLUMN "boundaryVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Region" ADD CONSTRAINT "Region_boundary_valid" CHECK (
  "boundaryVersion" >= 0
  AND (("boundary" IS NULL AND "boundaryMinLng" IS NULL AND "boundaryMinLat" IS NULL AND "boundaryMaxLng" IS NULL AND "boundaryMaxLat" IS NULL)
    OR ("boundary" IS NOT NULL AND jsonb_typeof("boundary") = 'object' AND "boundary"->>'type' IN ('Polygon', 'MultiPolygon')
      AND "boundaryMinLng" BETWEEN -180 AND 180 AND "boundaryMaxLng" BETWEEN -180 AND 180
      AND "boundaryMinLat" BETWEEN -90 AND 90 AND "boundaryMaxLat" BETWEEN -90 AND 90
      AND "boundaryMinLng" <= "boundaryMaxLng" AND "boundaryMinLat" <= "boundaryMaxLat"))
);

CREATE TABLE "RegionBoundaryVersion" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "boundary" JSONB,
    "actorId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegionBoundaryVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RegionBoundaryVersion_regionId_version_key" ON "RegionBoundaryVersion"("regionId", "version");

ALTER TABLE "RegionBoundaryVersion" ADD CONSTRAINT "RegionBoundaryVersion_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "Region"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegionBoundaryVersion" ADD CONSTRAINT "RegionBoundaryVersion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegionBoundaryVersion" ADD CONSTRAINT "RegionBoundaryVersion_version_valid" CHECK ("version" >= 1 AND char_length("reason") BETWEEN 1 AND 500);

-- History is evidence: no row changes after it is written, whatever role is used.
CREATE FUNCTION protect_region_boundary_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Region boundary history is append-only' USING ERRCODE = '23514'; END; $$;
CREATE TRIGGER region_boundary_version_append_only BEFORE UPDATE OR DELETE ON "RegionBoundaryVersion" FOR EACH ROW EXECUTE FUNCTION protect_region_boundary_version();
