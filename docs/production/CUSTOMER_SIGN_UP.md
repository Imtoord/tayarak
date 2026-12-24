# Customers make their own account, with a code by email

Status: **built; works wherever `EMAIL_PROVIDER` is set** (RIDER_SIGN_UP.md, "Turning it on"). Asked for by the owner on 14 December 2026; on 18 December 2026 the owner replaced SMS with email for good (D5).

## The steps

1. In the customer app: «حساب جديد», the email, then the 6-digit code (10 minutes, five guesses, one a minute, five an hour).
2. Name, mobile number and password (8 characters or more).
3. The customer is signed in and may order at once. Nobody has to accept the account.

A forgotten password goes by email too, and ends every session. The app is then signed in with the new password. The Google button is another way in: GOOGLE_SIGN_IN.md.

## What it does not prove

**The code proves the mailbox, not the phone.** Somebody can write a wrong number, or another person's. The owner chose no limit on a new account's first order. What remains against false orders: the limits every real order already has (`LIVE_COD_MAX_ORDER_PIASTERS`, `LIVE_COD_MAX_OPEN_ORDERS`), one customer account per phone and per email, the sign-up limits by network address, and staff closing an account. **The risk is the Rider's:** they pay the shop before the customer pays them.

There is no SMS: the phone is not proved by a code. Phone sign-up was removed (ACCOUNTS.md, "Codes go by email, never by SMS").

## Accounts that staff made

They have no email, so this recovery cannot reach them. While `CUSTOMER_STAFF_ONBOARDING=true`, a general administrator (SUPER_ADMIN) may give such a customer a new setup code from **الحسابات** («كلمة مرور جديدة»); they type it under «معايا كود تفعيل». A customer who has an email never gets one from staff. Make sure first that the person asking owns the account; it is written to the audit log.

## Safety

The same as for Riders: one answer whether or not the address has an account, codes stored only as hashes, limits by network address and by day, and the email removed with the account. A code asked for by one kind of sign-up is refused by the other, and no field chooses a role.

## One email and one phone number, a customer and a Rider

Since 15 December 2026 (owner: "الطيار لو عمل ايميل وعمل حساب ينفع يستخدم نفس الايميل ويعمل بيه اكونت عميل") one email may hold one customer account and one Rider account. Since 18 December 2026 (owner: "يقدر يسجل على عميل ومندوب بنفس الاميل ونفس الفون عادي") the phone number may too. Each side stays unique on its own (partial unique indexes, migrations `20261215100000_email_per_side` and `20261218100000_phone_per_side`): one customer account, and one account of any other role (Rider, shop, staff), per email and per number.

- **Signing in.** The apps say which account they open (`role` on `POST /api/auth/login`: `CUSTOMER` or `RIDER`); the password is checked against that account only. It grants nothing: the role used is the one `auth/me` returns, and the app still signs out of an account of the wrong kind. The portal and older apps say nothing: the account whose password matches opens, and when one password opens both, the one that is not a customer's (the portal never serves customers). Two password hashes are always checked, so the time taken does not tell whether a number holds one account or two.
- **Deleting on the web** (`/delete-account`) asks which account goes; without it, a password that opens both is refused (409).
- **Staff** may make a customer account on a Rider's number (`CUSTOMER_STAFF_ONBOARDING`); each account's setup code opens only that account.

«نسيت كلمة المرور» says which app asks (`role`: `CUSTOMER` or `RIDER`), so only that account gets the new password. An older app that does not say still works while the address holds one account; with two, it is refused and the person updates the app.
