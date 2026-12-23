-- Which sign-in registered a phone or browser for notifications. When somebody ends an account's other sessions (a new
-- password, "sign out other devices", staff), only the device of the session that stays keeps receiving them.
-- No foreign key: a session that simply runs out does not stop the notifications of its device, as before. Rows from
-- before this column have none and count as another device; the apps register again at their next start.
ALTER TABLE "DeviceToken" ADD COLUMN "sessionId" TEXT;
