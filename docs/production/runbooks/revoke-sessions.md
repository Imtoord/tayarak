# Sign everyone out

Every session is a row in `AuthSession`, and the API checks `expiresAt` on every request.

- **Everyone:**
  ```sh
  $compose exec -T postgres psql -U tayarak_admin -d tayarak -c 'UPDATE "AuthSession" SET "expiresAt" = now() WHERE "expiresAt" > now()'
  ```
- **One account (preferred):** in the portal, `/accounts` → the account → **الجلسات** → **إنهاء كل الجلسات**, with the reason. It is recorded in `AuditLog` (`ACCOUNT_SESSIONS_REVOKED`). An administrator can do it only for accounts in their regions, and never for their own (use "sign out other devices" on `/account`).
- **One account from the database:** add `AND "userId" = '<user id>'` to the command above. To keep that person out, deactivate the account in the portal: an inactive user is refused even with a valid session.

Write down who ran it, when and why in the incident log: a change made directly in the database is not in `AuditLog`.
