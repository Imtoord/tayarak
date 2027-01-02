-- The customer app on an iPhone may receive push notifications (docs/production/PUSH.md). The token is Firebase's, as on Android.
-- DROP reviewed: replaces DeviceToken_platform_check with the same rule plus IOS; no row or column is removed.
ALTER TABLE "DeviceToken" DROP CONSTRAINT "DeviceToken_platform_check";
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_platform_check" CHECK ("platform" IN ('ANDROID', 'IOS', 'WEB') AND length("token") BETWEEN 20 AND 4096);
