# Push notifications (D9)

Status: **server and apps built (Android), off by default.** The apps register only when built with the Firebase flags below; the server sends only with `PUSH_PROVIDER=fcm`. The in-app notices (`ChatNotice`, `GET /api/notifications`) stay the source of truth. A push only tells a closed app that a notice is waiting.

## What the server does

- **Devices:** `POST /api/devices {token, platform: "ANDROID", appVersion}` after sign-in and at each app start; `DELETE /api/devices {token}` at sign-out. A token belongs to whoever signed in last on that phone; five phones per person at most; account deletion removes them; tokens not seen for 90 days are removed.
- **Sending:** the leader-locked worker round (`DispatchService.leaderTick`) sends each **real-order** notice once, within 15 minutes of being written, then marks it `pushedAt`. Sandbox notices are never pushed. A failed send is retried in the next round until the notice is 15 minutes old. A token FCM reports as unregistered is deleted.
- **Content:** the notice title (Arabic), the order id, the notice kind and the notice id. A chat push says which side wrote («رسالة جديدة من المندوب») and carries the conversation's channel, so a tap opens it. Never a chat text, a name, an amount, an address or a position. A message already read on the screen is not pushed.
- **How loud:** chat pushes name the Android channel `tayarak_chat`, the others `tayarak_orders`. Both apps create the two at start with high importance (`MainActivity.kt`), so a notice sounds and drops down over other apps. New messages of one conversation replace each other.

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
- At sign-out, while the session still works, it sends `DELETE /api/devices`. A failure there never blocks signing out.
- Tapping a push opens what it is about over the app's notices list: the conversation, the order, the return or the route.
- **Shops** work in the portal, which has no push. Its notices list looks every 15 seconds (about once a minute behind another tab), rings on a new one, and shows a desktop notification where the browser allows it. A closed browser gets nothing.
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
3. Start the worker (`--profile worker`): it sends the pushes. Only **real-order** notices are pushed; sandbox notices never are.

iOS needs a Mac, an Apple Developer account and an APNs key in Firebase; it is not built.
