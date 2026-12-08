# Push notifications (D9)

Status: **server built, off by default; the apps do not register yet.** The in-app notices (`ChatNotice`, `GET /api/notifications`) stay the source of truth. A push only tells a closed app that a notice is waiting.

## What the server does

- **Devices:** `POST /api/devices {token, platform: "ANDROID", appVersion}` after sign-in and at each app start; `DELETE /api/devices {token}` at sign-out. A token belongs to whoever signed in last on that phone; five phones per person at most; account deletion removes them; tokens not seen for 90 days are removed.
- **Sending:** the leader-locked worker round (`DispatchService.leaderTick`) sends each **real-order** notice once, within 15 minutes of being written, then marks it `pushedAt`. Sandbox notices are never pushed. A failed send is retried in the next round until the notice is 15 minutes old. A token FCM reports as unregistered is deleted.
- **Content:** the notice title (Arabic), the order id, the notice kind and the notice id. Never a chat text, an amount, an address or a position.

## Settings

| Setting | Meaning |
|---|---|
| `PUSH_PROVIDER` | unset or `disabled`: nothing is sent (default). `fcm`: Firebase Cloud Messaging HTTP v1. `fake`: tests only. |
| `FCM_PROJECT_ID` | the Firebase project id |
| `FCM_CREDENTIALS_FILE` | path of the service-account key file, mounted into the **worker** container as a secret file |

The FCM sender signs its own OAuth token (RS256) from the key file and calls `https://fcm.googleapis.com/v1/projects/<id>/messages:send`; no Firebase SDK on the server. `test/push.test.mjs` checks it against a local stand-in, including the token signature. **It has not been run against Google.**

## What the owner must do to turn it on (D9)

1. Create a Firebase project (free tier) and add the two Android apps with their final application IDs (D6).
2. Download each app's `google-services.json` (kept out of Git) and create a service-account key for FCM.
3. Then the app slice can be built: `firebase_messaging` in both apps, the Android notification permission prompt, token registration with `/api/devices`, and opening the order from a tapped push.
4. On the server: mount the key file into the worker and set `PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID`, `FCM_CREDENTIALS_FILE`.

Until then the apps poll while open (every 15 s on active screens), as today.
