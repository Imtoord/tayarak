# Accounts, phone codes and two-step sign-in

Code: `apps/api/src/identity/`. Migration: `20261203002000_identity_accounts`. Tests: `apps/api/test/accounts.test.mjs`.

## Who gets an account, and how

| Role | Created by | First password | Forgotten password |
|---|---|---|---|
| Customer | themselves, in the app, by email code or Google (production/GOOGLE_SIGN_IN.md) | at sign-up; none with Google until they set one | email code |
| Shop, Rider | region administrator or above | setup code | phone code, or a new setup code |
| Support | region administrator or above | setup code | new setup code |
| Finance, region administrator | super administrator | setup code | new setup code |
| Super administrator | `pnpm user:create` on the server | chosen there | `pnpm user:create` for a new one |

- Nobody types another person's password. Staff create the account, then ask for a **setup code**: ten characters, shown once, valid for 72 hours and for one use. A new code replaces the old one.
- Wrong setup codes are limited by network address and do not cancel the code. It has 50 random bits, and otherwise anybody who knows the phone number could destroy it.
- Whoever gave a person a setup code cannot also be the independent third person for that person's payments.
- A region administrator can change an account only if all its regions and branches are theirs, and only for shops, Riders and support. Finance is above them, because finance approvals need two independent people.
- Disabling an account ends its sessions at once, and its notifications with them. Enabling it does not bring them back.
- A Rider still needs a vehicle and limits in `/riders` before they get offers. Their region changes there, not in the account.

## Signing in: the phone or the email

- `POST /api/auth/login` takes the password with a `phone`, or with an `email` and the app's `role` (`CUSTOMER` or `RIDER`); both at once is a 400. Shops and staff sign in with the phone only.
- One phone number and one mailbox may each hold a customer account and a Rider account. They are two accounts with two passwords: each app opens its own, and says so when the password belongs to the other app's account.
- Guesses are limited per number, per mailbox and per network address. A Gmail mailbox is one mailbox, whichever way the dots of its address are written. A new password starts the day's count again for the account's number and mailbox, whether it was set with a code by email, a phone code or a setup code.
- **After a new password**, by email or by phone code, the account's mailbox gets «كلمة المرور اتغيرت»: which account changed (customer or Rider) and the number it signs in with. The number on an account can differ from the one the person types, and the mail settles that for every version of the app.
- Both apps switch between «رقم الموبايل» and «الإيميل» on the sign-in screen (`packages/tayarak_api/lib/account_screens.dart`).

**First steps in the customer app.** The home shows a guest one card, «شوف المحلات اللي بتوصل لك», with the way to sign in or make an account. After that the app goes back to the tab that asked. While there is only one service area, it is the customer's area without asking; with more than one, the home asks for it once. The keyboard's «تم» does what the page's button does, in sign-in, a new account and a forgotten password.

## Codes go by email, never by SMS

Owner, 18 December 2026: no SMS. Every code goes by email (`EMAIL_PROVIDER`, `apps/api/src/identity/email.ts`):
- **Sign-up and its recovery** by email address: customers and Riders (CUSTOMER_SIGN_UP.md, RIDER_SIGN_UP.md). After a recovery the apps are signed in at once and show the number the account uses.
- **A phone account's codes** (`POST /api/auth/recovery/code` with a phone, `POST /api/auth/phone/code` signed in) go to the email **on that account**:
  - a shop, customer or Rider who forgot the password types the phone; the code reaches the account's email;
  - a phone change is confirmed by a code to the account's own email. Without an email on the account it answers 409.
  A recovery code changes the password of the account whose email received it, and of no other account on that number.
- Staff (support, finance, admin, super admin) never recover by code: their administrator gives a setup code.
- Staff may give a shop, Rider or staff account its email when creating or editing it (`email` on `POST /api/admin/users` and `PATCH /api/admin/users/:id`; `null` removes it). A customer's email is only theirs to change.
- Phone sign-up (`/api/auth/sign-up/code`, `/api/auth/sign-up`) is gone; `SmsSender`, `IDENTITY_SANDBOX_SMS_ENABLED` and `SMS_DAILY_LIMIT` were removed.

**Limits**, counted in PostgreSQL (`AttemptCounter`), so they hold across API instances:
- 10 email codes an hour from one address, `EMAIL_DAILY_LIMIT` in 24 hours for the whole service (default 300); past it, 503.
- The answer is the same for a phone with or without an account, and with or without an email; the code is never in the answer, and the email is sent after the answer.

- A code has 6 digits, lasts 10 minutes and allows 5 wrong guesses. One phone can ask once a minute and five times an hour.
- A correct code gives a ticket for 15 minutes, for one purpose and one use. Until that ticket is used the same code may be checked again, because the answer may have been lost on the way: it gives a new ticket in place of the first one, which ends when the first one would have.
- Every code (email, setup, second step, recovery) may be typed with Arabic or Persian digits, small letters, spaces and dashes.
- Answers are the same for phones with and without an account.

## Sessions

- **Length:** a session lasts at most 8 hours.
- **Staff** (support, finance, both administrator roles) are signed out after **30 minutes without a request**. The session row is then removed.
- **Number of sessions:** one account keeps its **5 newest sessions**. A sixth sign-in ends the oldest.
- **Clean-up:** every sign-in removes expired sessions of all accounts.
- **Phone apps stay signed in** (customer and Rider, Android only):
  - Signing in, or signing up by email (`auth/customer/sign-up`, `auth/rider/sign-up`), with `keepSignedIn: true` gives a **15-minute access token** and a **refresh token** that lasts 30 days from its last use.
  - `POST /api/auth/refresh` swaps the refresh token for a new pair. The old refresh token stops working when the new pair is used for the first time (`AuthSession.pairUsedAt`). Until then the answer may not have reached the phone, so the old token is exchanged again, and the pair that nobody used stops working.
  - If an old refresh token is presented after that, someone may hold a copy. The whole session then ends, and `AUTH_REFRESH_REUSED` is written to the audit log.
  - Staff and shops never get a refresh token, because they use the portal.
  - The apps keep the refresh token in Android's Keystore-backed storage (`flutter_secure_storage` 11.2.0, BSD-3-Clause). On the web nothing is kept.
  - The apps renew one request at a time, so they never present the same refresh token twice.
  - If the phone is offline, the token is kept. If the service refuses it, the token is deleted.
  - An app opened while the service cannot be reached says so, never "sign in": it tries again on its button, when it comes back to the front and twice a minute.
  - The apps compare a token's end with the service's clock (the `Date` header), so a wrong phone clock does not end a session.
  - A person whose phone loses the answer to a renewal stays signed in: the app asks again with the token it has.
- **Lists of open sessions** («حسابي» and the staff's account page) hold a phone that was left alone too, until its refresh token ends: that phone is still signed in, and can be signed out from there.
- **An ended session ends its notifications.** `DeviceToken.sessionId` says which sign-in registered a phone or browser. A new password, a new phone number, «خروج من الأجهزة التانية», turning the second step on, and staff ending the sessions, resetting the second step or disabling the account take the devices of the ended sessions away; the one that stays signed in keeps its own. Signing out on a phone takes that phone's own registration away, also when the app could not ask for it first. Nothing changes when nobody ended the session on purpose (it ran out, a sixth sign-in took its place, or an old refresh token came back): that phone goes on getting its notices.
- **Signing everyone out:** see `docs/production/runbooks/revoke-sessions.md`.

## Two-step sign-in

It uses an authenticator app (TOTP: SHA-1, 6 digits, 30 seconds). The portal draws the QR code itself.

- **Staff sign in with the phone number and the password alone** (support, finance and both administrator roles; owner, 31 December 2026), in every environment. Somebody who had set up a code before is not asked for it either, and «حسابي» does not offer it to them.
- `IDENTITY_STAFF_MFA_REQUIRED=true` brings the code back for all staff. Those who had one use it as before; the others get a session that opens only the enrolment screen until they enrol. A session opened without a code while the switch was off opens nothing more: sign in again.
- What protects a staff account while the switch is off: a password of at least 15 characters, the limits on guesses (10 a minute from one address and for one number, 50 a day for one number), the sign-out after 30 minutes without a request, and the audit log.
- Shops can turn it on for themselves, and are then asked at every sign-in. `SHOP_MFA_REQUIRED=true` requires it. The phone apps do not have it.
- `IDENTITY_MFA_KEY` (64 lowercase hex characters) encrypts the secrets. In staging and production, and wherever two-step sign-in is required, the API refuses to start without a valid key. If it is lost, everybody enrols again.
- A code is never accepted twice. Ten wrong codes in 15 minutes stop the second step for that account, also from other addresses.
- Eight recovery codes are shown once and stored as hashes. If someone loses the phone and the codes, the person who manages the account checks them in person and resets the second step.

## Deleting an account

A customer or a Rider deletes their own account, in the app or on `/delete-account`, with the password (`POST /api/auth/account/deletion` signed in, `POST /api/auth/account/deletion-by-password` on the web). Shops and staff ask an administrator, who disables it.

- **Refused while something is open** (409):
  - customer: a doctor's booking that is still to come; an order, or an order-anything request, that is not finished; a disputed one only while its help request is open;
  - Rider: an active order, parcel, ride or order-anything request; then goods cash that does not come out even, unpaid commission, or an unpaid fault charge (`docs/production/LEDGER.md`). The delivery fees a Rider keeps are theirs and never block.
- **Removed or replaced:** the name, phone and email, saved addresses, the people they book doctors for ([CLINICS.md](production/CLINICS.md)), the cart, sessions, devices, the second step, this account's codes and the pictures of a Rider's face (the one in use and the one waiting). When the number or the email also holds another account, that account and its codes stay as they are.
- **Kept**, under the account's id only: orders, the cash ledger, the audit log and help requests.

## Limits that remain

- Attempt limits per address are counted in memory, so several API instances need a shared limit at their proxy. The limits on phone codes and second steps are in the database.
- `trust proxy` accepts only a proxy on the same machine. Other hosting needs its own reviewed setting.
- Customers and Riders choose a password of 8–128 characters (owner decision D10, 12 December 2026; Riders from 15 December 2026), with the easy-password checks in `password-policy.ts` (no runs, no common passwords, no phone number, at least 5 different characters). Staff and shops keep 15–128. Signing in checks only 8–128.
- A customer whose account staff made has no email and cannot add one in the app yet, so a forgotten password needs a new setup code from staff (CUSTOMER_SIGN_UP.md). Staff do not type the address for them: a wrong one would give a stranger the account's codes.

## Going back

The migration only adds. Older code ignores the new tables and columns, but an account that has a second step could then sign in with its password alone. Restore the pre-migration backup instead of running the old version against the new database.
