# Sign everyone out

Every session is a row in `AuthSession`, and the API checks `expiresAt` on every request.

- **Everyone:**
  ```sh
  $compose exec -T postgres psql -U tayarak_admin -d tayarak -c 'UPDATE "AuthSession" SET "expiresAt" = now() WHERE "expiresAt" > now()'
  ```
- **One account:** add `AND "userId" = '<user id>'`. To keep that person out, deactivate the account in the portal: an inactive user is refused even with a valid session.

Write down who ran it, when and why in the incident log: a change made directly in the database is not in `AuditLog`.
