# Push notifications (D9)

Status: **server and apps built (Android, and the customer app on the iPhone), off by default.** No push has reached an iPhone yet: see «iPhone» below. The apps register only when built with the Firebase flags below; the server sends only with `PUSH_PROVIDER=fcm`. The in-app notices (`ChatNotice`, `GET /api/notifications`, with `?anything=1` for order-anything requests too) stay the source of truth. A push only tells a closed app that a notice is waiting.

## What the server does

- **Devices:** `POST /api/devices {token, platform: "ANDROID" or "IOS", appVersion}` after sign-in and at each app start; `DELETE /api/devices {token}` at sign-out. A token belongs to whoever signed in last on that phone; five phones per person at most; account deletion removes them, and so does the end of that phone's session, by signing out on it or from elsewhere (`docs/ACCOUNTS.md`, «Sessions»); tokens not seen for 90 days are removed.
- **Sending:** a leader-locked worker round of its own (`DispatchService.pushTick`, every 5 seconds) sends each **real-order** notice once, within 15 minutes of being written, then marks it `pushedAt`. Sandbox notices are never pushed. A failed send is retried in the next round until the notice is 15 minutes old. A token FCM reports as unregistered is deleted. People are told side by side, and a phone or browser whose service does not answer within 10 seconds is left alone for half a minute (a whole service after three of them), so it holds up nobody else.
- **Content:** the notice title (Arabic), the order id, the notice kind and the notice id. A chat push says which side wrote («رسالة جديدة من المندوب») and carries the conversation's channel, so a tap opens it. Never a chat text, a name, an amount, an address or a position. A message already read on the screen is not pushed, in an order's conversation or a request's.
- **How loud:** chat pushes name the Android channel `tayarak_chat`, the others `tayarak_orders`. Both apps create the two at start with high importance (`MainActivity.kt`), so a notice sounds and drops down over other apps. New messages of one conversation replace each other. An iPhone gets the same through the `apns` part: the default sound, at once, and one notice per conversation (`apns-collapse-id`).

## Settings

| Setting | Meaning |
|---|---|
| `PUSH_PROVIDER` | unset or `disabled`: nothing is sent (default). `fcm`: Firebase Cloud Messaging HTTP v1. `fake`: tests only. |
| `FCM_PROJECT_ID` | the Firebase project id |
| `FCM_CREDENTIALS_FILE` | path of the service-account key file, mounted into the **worker** container as a secret file |

The FCM sender signs its own OAuth token (RS256) from the key file and calls `https://fcm.googleapis.com/v1/projects/<id>/messages:send`; no Firebase SDK on the server. `test/push.test.mjs` checks it against a local stand-in, including the token signature. **It has not been run against Google.**

## The apps

`packages/tayarak_api/lib/push.dart` (firebase_core 5.2.0 and firebase_messaging 17.1.0, BSD-3-Clause):

- After every sign-in, sign-up or restored session it asks Android for the notification permission (once, on Android 13 and later), reads this phone's FCM token and sends it to `POST /api/devices`. A new token is sent again when FCM changes it.
- A registration that failed is repeated when the app comes back to the front, and otherwise by itself after a pause that grows from half a minute to ten minutes, until it works or the person signs out. A tapped push and a notice in front never wait for it.
- At sign-out, while the session still works, it sends `DELETE /api/devices` for each token it sent. A registration that is still on its way is waited for first. All of this may take five seconds, and a failure never blocks signing out: the service also removes the phone when its session signs out.
- Tapping a push opens what it is about over the app's notices list: the conversation, the order, the order-anything request, the return or the route.
- **Shops** work in the portal. See «Browser push» below.
- While the app is in front Firebase shows nothing, so the app shows the same notice itself, except for the conversation already on the screen.
- When notices are blocked in the phone's settings, the notices list says so and opens those settings. The phone registers either way.

Firebase settings come from the build, never from a file in Git. `scripts/firebase-defines.mjs` reads them from the app's `google-services.json`, kept outside the repository:

```sh
flutter build apk --release --dart-define=API_BASE_URL=https://<api host>/api/ \
  $(node ../../scripts/firebase-defines.mjs <secrets>/customer-google-services.json com.tayarak.customer)
```

A build without these flags, the web build and every test run with push off.

## Turning it on (owner decision D9, made 9 December 2026)

Firebase project `tayarak-19ed6`, Android apps `com.tayarak.customer` and `com.tayarak.rider` (D6). The owner keeps the two `google-services.json` files and the service-account key outside Git.

On the server:

1. Copy the service-account key to `deploy/secrets/fcm-service-account.json` (Git ignores that folder), owned by uid 1000 (the image's `node` user), `chmod 600`. Compose mounts the folder read-only into the API and the worker at `/run/secrets/tayarak`.
2. In `deploy/.env.prod`: `PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID=<project id>`, `FCM_CREDENTIALS_FILE=/run/secrets/tayarak/fcm-service-account.json`. The API refuses to start if the file is missing or unreadable.
3. Start the worker, `$compose up -d worker` ([runbooks](runbooks/README.md)): it sends the pushes. Only **real-order** notices are pushed; sandbox notices never are.

## iPhone (customer app)

Built on 2 January 2027, not tried on a phone. In front, `ios/Runner/AppDelegate.swift` holds each push for up to two seconds until the app says to show it; it stays quiet for the conversation already on the screen. To turn it on:

1. Firebase, project `tayarak-19ed6`: the iOS app `com.tayarak.customer` was added on 2 January 2027, and the owner uploaded the Apple team's APNs key under Cloud Messaging the same day (no push sent yet). TestFlight and the App Store use the production key slot. Keep `GoogleService-Info.plist` and the key outside Git. `flutterfire configure` is not used: it writes these settings into the repository.
2. The Apple App ID `com.tayarak.customer` needs the Push Notifications capability.
3. The server must run a version with the migration `20270102120000_iphone_push`. An older one answers 400 to an iPhone's registration; the app then works without push and tries again by itself.
4. Build with the iOS app's own values, not Android's:

```sh
flutter build ipa --release --dart-define=API_BASE_URL=https://<api host>/api/ \
  $(node ../../scripts/firebase-defines.mjs <secrets>/GoogleService-Info.plist com.tayarak.customer)
```

A release build (or an Xcode Archive) without a valid `API_BASE_URL` fails at build time: the Runner target's "Guard: Release API base" phase (`ios/scripts/guard_release_api_base.sh`) refuses a missing, non-`https` or local address, the same way Android's Gradle guard does. Without that guard the `.ipa` would build and then open to a black screen, because `TayarakApi.validateBase` throws in `main()` before the first frame. When archiving from Xcode, run the `flutter build` command above first so the values are written into `ios/Flutter/Generated.xcconfig`.

The iPhone app has its own version, `1.0.0`, written in `ios/Runner/Info.plist` (`CFBundleShortVersionString`); `pubspec.yaml` stays Android's. Its build number is still the one after the `+` in `pubspec.yaml`, and every upload to App Store Connect needs a higher one: `--build-number=<n>`. Add `--dart-define=APP_VERSION=1.0.0` so the app shows the same version.

The iPhone does not keep the session between launches yet (`session_store.dart` is Android only), so a tap that starts the closed app asks the person to sign in first.

## Browser push (the shops' portal)

Admins get the same browser alerts for what waits for their decision: see [STAFF_INBOX.md](STAFF_INBOX.md).


Status: **built, off until `WEB_PUSH_PRIVATE_KEY` is set.** It needs no account: it is the open Web Push standard (RFC 8030, 8291, 8292), written with Node's own crypto in `apps/api/src/notifications/web-push.ts`.

- **How it works:** the shop presses «فعّل الإشعارات». The browser makes a subscription for our public key (`GET /api/devices/web-key`) and the portal sends it to `POST /api/devices {token, platform: "WEB"}`. The worker then sends each real-order notice to it, encrypted for that browser. `public/sw.js` shows the alert with the portal's tab closed, and a click opens the orders, or the conversation for a customer's message; a portal tab that is already open moves there itself, on whatever screen it is (`session-gate.tsx`).
- **What it carries:** the same as a phone push: title, order id (or `doctorBookingId` for a doctor's turn), kind and notice id. Never a name, an amount or a text.
- **What it skips:** notices about the shop's own taps (`VENDOR_STATUS`, `VENDOR_READY`).
- **Safety:** the server calls only the browsers' own push services (Google, Mozilla, Apple, Microsoft) and follows no redirect. Signing out removes the subscription.
- **Limits:** the browser itself must be running (on a phone, Chrome may be in the background). An iPhone needs the portal added to the home screen first; the portal says so. Notifications must also be allowed for the browser in Windows or Android settings.
- **Check:** «إعدادات المحل» has «جرّب الإشعار» (`POST /api/devices/test`), a real push to that browser.

Turning it on:

1. Make a key once, on the server, and keep it only in `deploy/.env.prod`:
   `node -e "const c=require('crypto').createECDH('prime256v1');c.generateKeys();console.log(Buffer.concat([Buffer.alloc(32),c.getPrivateKey()]).subarray(-32).toString('base64url'))"`
2. Set `WEB_PUSH_PRIVATE_KEY` to it and `WEB_PUSH_SUBJECT` to the portal's https address.
3. Start the API and the worker again. Changing the key later means that each shop must open the portal once more.

Run on 14 December 2026 against the synthetic lab, on Windows: Edge showed a test alert and a new-order alert with the portal's tab closed. Chrome did the same, after its notifications were allowed in the Windows settings (while they were off, the message arrived and nothing was shown). Firefox, Safari and phones were not tried.
