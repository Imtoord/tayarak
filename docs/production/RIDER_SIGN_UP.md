# Riders make their own account, on one page

Status: **one page with no code since 1 January 2027** (asked for by the owner). It works with or without a mailbox (`EMAIL_PROVIDER`); forgotten passwords and the messages about the decision need one. Before, from 14 December 2026, a code by email came first, in place of SMS; SMS was dropped for good on 18 December 2026 (D5).

## The steps

1. In the Rider app: «سجّل كمندوب». One page: a Google button, or name, mobile number, vehicle, area, password and, if they like, an email. Only areas and vehicles staff have set up are offered.
2. The account exists and the Rider is signed in, but `INACTIVE`: the app says only «حسابك اتعمل، هنفعّله خلال 24 ساعة» (no photo is asked for; it is optional in «حسابي»), and going online is refused. **Staff must keep that promise**; nothing in the system calls or reminds them after 24 hours.
3. The request shows on **طلبات الانضمام** with the mark «عمل حسابه بنفسه». Support may note the call; **only an administrator accepts or declines**.
   - **Accept:** the Rider becomes `ACTIVE` with the region's limits for that vehicle (change them on the Riders page), and gets an email if they gave one.
   - **Decline:** the account closes, its sessions end, the phone and email are free again. An email goes only to an address that a code or Google proved.

A forgotten password in the Rider app goes by email too, and ends every session. The app is then signed in with the new password. The Google button is another way in: GOOGLE_SIGN_IN.md. A Rider whose account staff made may have no email on it: staff give them a setup code as before, and they type it on the portal's sign-in page («معايا كود تفعيل»), where the invitation sends them. The Rider app no longer has that button (1 January 2027). Customers have their own page: CUSTOMER_SIGN_UP.md.

## Why staff must accept

**Nothing typed on the page is proved: not the phone, not the email, not the person.** A Rider pays shops and carries customers' cash, so staff call the number and see the ID first. Until then a wrong or borrowed number can only sit in a request, and declining frees it.

## Safety

- **The typed email stays on the join request, not on the account**, until an administrator accepts. On the account it would keep its real owner out, or let them into somebody else's account through Google or a recovery code. Staff read it back on the call. If another Rider or shop account already has it, the account is accepted without an email and the page says so.
- Limits on new accounts without a code: 20 an hour per network address, 10 a day per number.
- The page says when a number already has an account; the limits above slow anybody who tries numbers one after another.
- The code routes stay for older Rider apps and for customers. The next lines are about them.
- Asking for a code gives the same answer whether or not the address has an account. An address that has one gets a message saying so; recovery for an unknown address sends nothing.
- Codes and tickets are stored only as hashes (`EmailChallenge`, deleted after 7 days). The code is never in an answer or a log.
- Limits: 10 codes an hour per network address and `EMAIL_DAILY_LIMIT` (300) a day for the whole service.
- Staff and shops cannot recover this way.
- Deleting the account removes the email.

## Turning it on

Any mailbox that allows SMTP over TLS works. For a pilot, a Gmail account made for Tayarak is enough (about 500 messages a day): turn on 2-Step Verification, then make an **App password** at myaccount.google.com/apppasswords. Before launch, use a mail service with the company's own domain, so messages do not land in spam.

In `/opt/tayarak/shared/.env.prod`, typed on the server:

```
EMAIL_PROVIDER=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=<the address>
SMTP_PASSWORD=<the app password, without spaces>
EMAIL_FROM=<the address>
```

Then `up -d api worker`. The API refuses to start if one is missing, and names the setting, never its value. Undo: `EMAIL_PROVIDER=disabled`; accounts already made keep working.

**Not tested yet:** sending through a real mailbox. The tests use an in-memory one.
