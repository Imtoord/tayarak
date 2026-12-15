# Accounts, phone codes and two-step sign-in

Code: `apps/api/src/identity/`. Migration: `20261203002000_identity_accounts`. Tests: `apps/api/test/accounts.test.mjs`.

## Who gets an account, and how

| Role | Created by | First password | Forgotten password |
|---|---|---|---|
| Customer | themselves, in the app | at sign-up | phone code |
| Shop, Rider | region administrator or above | setup code | phone code, or a new setup code |
| Support | region administrator or above | setup code | new setup code |
| Finance, region administrator | super administrator | setup code | new setup code |
| Super administrator | `pnpm user:create` on the server | chosen there | `pnpm user:create` for a new one |

- Nobody types another person's password. Staff create the account, then ask for a **setup code**: ten characters, shown once, valid for 72 hours and for one use. A new code replaces the old one.
- Wrong setup codes are limited by network address and do not cancel the code. It has 50 random bits, and otherwise anybody who knows the phone number could destroy it.
- Whoever gave a person a setup code cannot also be the independent third person for that person's payments.
- A region administrator can change an account only if all its regions and branches are theirs, and only for shops, Riders and support. Finance is above them, because finance approvals need two independent people.
- Disabling an account ends its sessions at once. Enabling it does not bring them back.
- A Rider still needs a vehicle and limits in `/riders` before they get offers. Their region changes there, not in the account.

## Phone codes are simulated

No SMS company is contracted, and no message is ever sent. Codes go through `SmsSender` (`apps/api/src/identity/sms.ts`), which has two settings:
- **Off, the default everywhere.** The code routes answer 503, and nothing is counted or stored.
- **The simulator.** It needs `IDENTITY_SANDBOX_SMS_ENABLED=true`, `NODE_ENV=test` and a `_test` database. It sends nothing, and returns the code inside its own answer, so the apps can show it as a simulated message.

A provider adapter (owner decision D5) implements the same interface and never puts the code in the answer.

**SMS-pumping protection** (roadmap F5a), counted in PostgreSQL (`AttemptCounter`), so it holds across API instances:
- Codes go to Egyptian mobile numbers only: `+201` and nine more digits. Other numbers get 400.
- 10 codes an hour from one address.
- 10 codes an hour to one block of 10,000 consecutive numbers.
- `SMS_DAILY_LIMIT` codes in 24 hours across the whole service, default 1000. Past it, the routes answer 503 until the window ends. A value that is not a whole number from 1 to 1,000,000 turns sending off rather than lifting the cap.
- Every request that reaches these checks counts, even if a later check refuses it. One caller can use up the daily cap only from many addresses, and the cap then stops costs rather than service for everyone else's existing accounts: sign-in does not need a code.


- A code has 6 digits, lasts 5 minutes and allows 5 wrong guesses. One phone can ask once a minute and five times an hour.
- A correct code gives a ticket for 15 minutes, for one purpose and one use.
- Answers are the same for phones with and without an account.

## Sessions

- **Length:** a session lasts at most 8 hours.
- **Staff** (support, finance, both administrator roles) are signed out after **30 minutes without a request**. The session row is then removed.
- **Number of sessions:** one account keeps its **5 newest sessions**. A sixth sign-in ends the oldest.
- **Clean-up:** every sign-in removes expired sessions of all accounts.
- **Phone apps stay signed in** (customer and Rider, Android only):
  - Signing in with `keepSignedIn: true` gives a **15-minute access token** and a **refresh token** that lasts 30 days from its last use.
  - `POST /api/auth/refresh` swaps the refresh token for a new pair. The old refresh token stops working.
  - If an old refresh token is presented again, someone may hold a copy. The whole session then ends, and `AUTH_REFRESH_REUSED` is written to the audit log.
  - Staff and shops never get a refresh token, because they use the portal.
  - The apps keep the refresh token in Android's Keystore-backed storage (`flutter_secure_storage` 11.2.0, BSD-3-Clause). On the web nothing is kept.
  - The apps renew one request at a time, so they never present the same refresh token twice.
  - If the phone is offline, the token is kept. If the service refuses it, the token is deleted.
  - A refresh token issued while the phone lost its connection is lost with it, so that person signs in again.
- **Signing everyone out:** see `docs/production/runbooks/revoke-sessions.md`.

## Two-step sign-in

It uses an authenticator app (TOTP: SHA-1, 6 digits, 30 seconds). The portal draws the QR code itself.

- **Required** for support, finance and both administrator roles. In staging and production it cannot be turned off: the API refuses to start with `IDENTITY_STAFF_MFA_REQUIRED=false`. In development it is on unless `.env` says `IDENTITY_STAFF_MFA_REQUIRED=false`. In tests it is off unless a test sets it to `true`. Until they enrol, their session opens only the enrolment screen. Shops can turn it on. The phone apps do not have it.
- `IDENTITY_MFA_KEY` (64 lowercase hex characters) encrypts the secrets. While two-step sign-in is required, the API refuses to start without a valid key. If it is lost, everybody enrols again.
- A code is never accepted twice. Ten wrong codes in 15 minutes stop the second step for that account, also from other addresses.
- Eight recovery codes are shown once and stored as hashes. If someone loses the phone and the codes, the person who manages the account checks them in person and resets the second step.

## Limits that remain

- Attempt limits per address are counted in memory, so several API instances need a shared limit at their proxy. The limits on phone codes and second steps are in the database.
- `trust proxy` accepts only a proxy on the same machine. Other hosting needs its own reviewed setting.
- Everybody chooses a password of 15–128 characters (owner, 15 December 2026; from 12 December customers had been allowed 8 under D10), with the easy-password checks in `password-policy.ts` (no runs, no common passwords, no phone number, at least 5 different characters). Signing in still accepts any stored password of 8 or more, so a customer who chose a shorter one then is never locked out.
- There is no account deletion by the customer yet. It depends on the data-retention policy.

## Going back

The migration only adds. Older code ignores the new tables and columns, but an account that has a second step could then sign in with its password alone. Restore the pre-migration backup instead of running the old version against the new database.
