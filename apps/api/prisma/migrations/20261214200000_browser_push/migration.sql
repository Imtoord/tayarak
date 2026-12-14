-- The shops' portal may receive push notifications in the browser (docs/production/PUSH.md). For WEB, the token is the
-- browser's subscription (its push address and its two public values), written one way by the API.
-- DROP reviewed: replaces DeviceToken_platform_check with the same rule plus WEB; no row or column is removed.
ALTER TABLE "DeviceToken" DROP CONSTRAINT "DeviceToken_platform_check";
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_platform_check" CHECK ("platform" IN ('ANDROID', 'WEB') AND length("token") BETWEEN 20 AND 4096);
