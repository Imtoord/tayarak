# «كمّل بحساب Google»: sign-in and sign-up with Google

Status: **on, on staging, since 23 December 2026.** Asked for by the owner that day, for both apps. The button shows in app builds made after pull request #251; older builds do not have it. The automatic tests sign their own tokens with throwaway keys (`apps/api/test/google-sign-in.test.mjs`). On an Android 14 emulator the tester build of the customer app opened Google's account list for «طيارك» against the staging server, and closing it gave the sign-in screen back. **A whole sign-in with a real Google account has not been run yet, in either app.**

## What the person sees

The Google button sits under «تسجيل الدخول» and on the first step of a new account, in the customer and the Rider app. On the Rider's one-page sign-up it comes first, over the fields, because it saves the email and the password. The apps ask `GET /api/auth/google/options` and show it only while the service has Google on, so it can be turned on or off without a new build.

1. They pick a Google account on the phone.
2. **An account of this app exists** (same Google account, or same Gmail address, with or without its dots): signed in.
3. **No account:** one last step with the name filled in, the mobile number, and for a Rider the area and vehicle. **No code and no password.** A new Rider still waits for staff (RIDER_SIGN_UP.md). At an address Google does not run, a new Rider fills the one sign-up page with a password instead of asking for a code; that account is not linked to Google.

A Google account on an address that Google does not run (Yahoo, Outlook, a company mailbox) gets one code by email the first time. The code opens and links the account that is on the address, or leads to the last step of a new one. After that the button signs in at once.

The phone number is asked for because the Rider and the customer need it. Google proves the mailbox, not the phone, as an email code does.

## The rules on the server (`identity/google.ts`, `EmailAccounts.google`)

- The token must be signed by one of Google's published keys (RS256), made for our client ID, issued by Google and not expired. The keys are kept as long as Google says; unknown key IDs make at most one request a minute.
- **The person is Google's `sub`**, never the email. It is stored in `User.googleSub`, unique for the customer side and for the other side, like the email and the phone: one Google account may hold one customer and one Rider account.
- **An existing account is linked by email only when Google runs the mailbox** (Gmail, or a Workspace domain). For a Google account on any other address the answer is `EMAIL_CODE`, whatever is on the address: Google saw it once, and it may have changed hands since. `POST auth/google/code` sends a code and `POST auth/google/verify` takes it, then links and signs in, or gives the ticket for a new account. The link is written to the audit log (`GOOGLE_LINKED`).
- A shop's or staff member's account is never opened or linked from here, and a closed account is refused.
- An account made with Google has no password. It confirms with Google (a token of the last ten minutes) to set one, to change the phone, or to delete the account. «نسيت كلمة المرور» also gives it one; the web page for deleting an account asks for a password, so such a person deletes in the app, or sets one first; the page says so and gives the support email.
- Deleting the account or declining a Rider's request removes the Google link. So does a new email from staff, which also ends the sessions: a Rider without a password then sets one through «نسيت كلمة المرور» at the new address, or with a setup code.
- Tokens are never stored or logged.

## The Google side (set up on 23 December 2026)

Google Cloud Console, project **tayarak-19ed6** (the Firebase project), with the owner's account. It costs nothing.

1. **Google Auth Platform → Branding:** app name «طيارك», the support email, and the portal's home, `/privacy` and `/terms` pages. Google asks for these links before it lets the app be published, and their domain has to be listed under "Authorized domains". The domain is `sslip.io` for now: **when Tayarak has its own domain, change the three links and the authorized domain here.** No logo: a logo starts a review by Google.
2. **Audience:** External, **In production**. Only the name, email and profile are used, so Google asks for no review.
3. **Clients:** one Web client, `tayarak-server`, with no origins or redirects. Its client ID is what the server and the apps use. Its secret is not used.
4. **Android clients:** eight. A client holds one package and one SHA-1, and Google matches both with the installed app, so each app needs one for every key that may have signed it. Google Play lists three keys for each app (Play Console → the app → **Test and release → App integrity → App signing**), and the tester APKs have their own:

| Client | Package name | Signed with | SHA-1 |
|---|---|---|---|
| `customer-play` | `com.tayarak.customer` | Google Play, current key | `DF:40:BB:DA:03:BF:13:87:2D:C3:F3:4D:4E:8F:79:18:E0:DD:7C:6F` |
| `customer-play-post-quantum` | `com.tayarak.customer` | Google Play, post-quantum key | `CC:3F:E6:5F:B3:38:02:D3:94:FB:8A:86:68:E9:55:05:70:27:6D:70` |
| `customer-play-first-key` | `com.tayarak.customer` | Google Play, earlier key | `44:06:B4:3D:20:1F:72:DC:84:75:22:A3:68:48:E3:AA:3C:29:80:78` |
| `customer-tester` | `com.tayarak.customer` | tester APK | `20:BA:F1:F7:AD:CE:C2:F8:CB:91:5A:84:9A:81:ED:D2:43:A8:8B:04` |
| `rider-play` | `com.tayarak.rider` | Google Play, current key | `DE:2B:B5:2D:AA:D9:A5:73:4F:07:C3:7B:45:D3:2C:9B:F6:F2:1A:48` |
| `rider-play-post-quantum` | `com.tayarak.rider` | Google Play, post-quantum key | `A0:4A:5B:0C:83:5C:EA:62:A1:E4:91:1A:DB:8A:71:39:15:F5:94:74` |
| `rider-play-first-key` | `com.tayarak.rider` | Google Play, earlier key | `FC:51:32:BC:28:53:87:58:87:C8:8C:2A:C5:38:1A:8C:D3:EB:1B:69` |
| `rider-tester` | `com.tayarak.rider` | tester APK | the same as `customer-tester` |

5. On the server, in `/opt/tayarak/shared/.env.prod`: `GOOGLE_CLIENT_ID=<the web client ID>`, then `up -d api`. The API refuses to start with a value that is not a client ID. Check: `GET /api/auth/google/options` answers `"enabled":true`. Undo: remove it; the button disappears, and accounts made with Google get a password through «نسيت كلمة المرور».

A new or changed client can take from five minutes to a few hours to work.

**If the first press on a slow phone fails:** Android gives Google three seconds to answer, and Google's service may still be loading after a restart (seen on the emulator). The app asks a second time by itself, and only then says «جوجل ما فتحش. جرّب تاني».

**If the account list closes and nothing happens**, the SHA-1 or the package of the installed app has no Android client: Android reports that the same way as a person who closed the list. A build signed with a new key (a new tester key, or a key change in Play) needs a client of its own.

Deploy the server before the apps that carry the button. Older apps keep working. If the server has to go back to an older version, sign-up and recovery in the new apps still work: they send the step again without the fields it does not know.

## Recovery fixes made with it (23 December 2026)

People reset their password and still could not sign in. Three things were changed. Only the first is proven to have hit someone: on staging, on 21 December, a recovery ended in 409.

- **The Rider app sent a code to an address that only had a customer account**, then refused it at the last step (409). Two filters were spread one over the other and the wider one won. Now the mail says which app the account is for, and no code is sent.
- **A new password typed in the other app got "wrong number or password".** With the right password it now says that the number's account is for the other app. The same staging log shows wrong-password answers right after two successful recoveries; this would explain them, and so would a different phone number. The log does not say which.
- **After a reset, the person had to type a phone number that nobody had ever checked.** The apps now sign in with the new password at once and show the number the account uses.

A review of the change found more ways to end at "wrong password", none of them seen on staging, now closed with tests:

- `+20 010…` was stored with its extra 0 and never matched `010…` again. It is now read as `+2010…` everywhere, in the staff searches too, and a migration corrects numbers already stored that way. Staging had none.
- With an account in each app, the password of one gave "wrong password" in the other. It now says that it belongs to the other app.
- A phone set 15 minutes or more ahead refused every session as soon as it was opened. The apps go by the server's clock.
- A password pasted with a space at the end was saved with it. It is refused.
- A Gmail address typed with other dots than at sign-up never got its code.
- After five codes in an hour the app said "wait a minute". It now says an hour.
- Somebody whose account in this app is closed, or is a shop's, was invited to make a new one. The mail now says to call Tayarak.

Recovery by email keeps to customers and Riders. Shops recover in the portal, and staff get a new setup code.

## Migration and going back

- `20261223120000_google_sign_in` only adds: `User.googleSub` with two partial unique indexes, and `EmailChallenge.googleSub`.
- `20261223130000_gmail_mailbox_index` adds one index.
- `20261223140000_phone_extra_zero` corrects account numbers stored as `+20010…`. It leaves a number alone when another account of the same side already has the right form; that person gets in through «نسيت كلمة المرور» with the email. To see if there are any after the deploy: `SELECT count(*) FROM "User" WHERE "phone" ~ '^\+2001[0125][0-9]{8}$'`.

Going back follows [runbooks/rollback.md](runbooks/rollback.md). Older code runs with all three in place. One thing to check afterwards: older code does not clear `googleSub` when it deletes an account, declines a Rider, or takes a new email from staff (`emailChanged` in the audit log, under `ACCOUNT_UPDATED`, `ACCOUNT_ENABLED` or `ACCOUNT_DISABLED`). Clear it on those accounts before going forward again.
