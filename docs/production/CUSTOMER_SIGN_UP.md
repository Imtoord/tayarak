# Customers make their own account, with a code by email

Status: **built; works wherever `EMAIL_PROVIDER` is set** (RIDER_SIGN_UP.md, "Turning it on"). Asked for by the owner on 14 December 2026, until an SMS provider is chosen (D5).

## The steps

1. In the customer app: «حساب جديد», the email, then the 6-digit code (10 minutes, five guesses, one a minute, five an hour).
2. Name, mobile number and password (8 characters or more).
3. The customer is signed in and may order at once. Nobody has to accept the account.

A forgotten password goes by email too, and ends every session.

## What it does not prove

**The code proves the mailbox, not the phone.** Somebody can write a wrong number, or another person's. The owner chose no limit on a new account's first order. What remains against false orders: the limits every real order already has (`LIVE_COD_MAX_ORDER_PIASTERS`, `LIVE_COD_MAX_OPEN_ORDERS`), one account per phone and per email, the sign-up limits by network address, and staff closing an account. **The risk is the Rider's:** they pay the shop before the customer pays them.

Before a public launch: SMS codes, so the phone is proved. The phone-code screens and routes are still in the code for that day; no button opens them.

## Accounts that staff made

They have no email, so this recovery cannot reach them. While `CUSTOMER_STAFF_ONBOARDING=true`, a general administrator (SUPER_ADMIN) may give such a customer a new setup code from **الحسابات** («كلمة مرور جديدة»); they type it under «معايا كود تفعيل». A customer who has an email never gets one from staff. Make sure first that the person asking owns the account; it is written to the audit log.

## Safety

The same as for Riders: one answer whether or not the address has an account, codes stored only as hashes, limits by network address and by day, and the email removed with the account. A code asked for by one kind of sign-up is refused by the other, and no field chooses a role.
