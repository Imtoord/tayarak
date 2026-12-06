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

No SMS company is contracted, and no message is ever sent. With `IDENTITY_SANDBOX_SMS_ENABLED=true`, `NODE_ENV=test` and a `_test` database, the service returns the code inside its own answer, and the apps show it as a simulated message. Anywhere else the same calls answer 503. Before launch, an SMS adapter replaces `sendCode`'s return value; the rest stays as it is.

- A code has 6 digits, lasts 5 minutes and allows 5 wrong guesses. One phone can ask once a minute and five times an hour.
- A correct code gives a ticket for 15 minutes, for one purpose and one use.
- Answers are the same for phones with and without an account.

## Two-step sign-in

It uses an authenticator app (TOTP: SHA-1, 6 digits, 30 seconds). The portal draws the QR code itself.

- **Required** for support, finance and both administrator roles. In staging and production it cannot be turned off: the API refuses to start with `IDENTITY_STAFF_MFA_REQUIRED=false`. In development it is on unless `.env` says `IDENTITY_STAFF_MFA_REQUIRED=false`. In tests it is off unless a test sets it to `true`. Until they enrol, their session opens only the enrolment screen. Shops can turn it on. The phone apps do not have it.
- `IDENTITY_MFA_KEY` (64 lowercase hex characters) encrypts the secrets. While two-step sign-in is required, the API refuses to start without a valid key. If it is lost, everybody enrols again.
- A code is never accepted twice. Ten wrong codes in 15 minutes stop the second step for that account, also from other addresses.
- Eight recovery codes are shown once and stored as hashes. If someone loses the phone and the codes, the person who manages the account checks them in person and resets the second step.

## Limits that remain

- Attempt limits per address are counted in memory, so several API instances need a shared limit at their proxy. The limits on phone codes and second steps are in the database.
- `trust proxy` accepts only a proxy on the same machine. Other hosting needs its own reviewed setting.
- Passwords need 15 characters, because a customer has no second step. Whether customers get a shorter minimum is an owner decision.
- There is no account deletion by the customer yet. It depends on the data-retention policy.

## Going back

The migration only adds. Older code ignores the new tables and columns, but an account that has a second step could then sign in with its password alone. Restore the pre-migration backup instead of running the old version against the new database.
