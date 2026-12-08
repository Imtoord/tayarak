# Android release builds (roadmap F6b–F6d)

How the customer and Rider apps are built for Google Play, and what the owner still has to provide.

**Status:**
- The settings below are in the repository.
- The CI job `android-bundle` (`.github/workflows/mobile.yml`) builds both bundles in every pull request and checks them.
- No bundle has been built on the development machine, because its Android SDK licenses are not accepted (an owner decision).
- No app has been installed on a phone yet.

## What a release build is

| Setting | Value | Why |
|---|---|---|
| App name on the phone | `طيارك` (customer), `طيارك المندوب` (Rider) | No "preview" or "trial" in the name. Inside the apps, the notices that real ordering and payment are off stay until phase F3 turns them on |
| `compileSdk` / `targetSdk` / `minSdk` | 36 / 36 / 24 | Written out, equal to the pinned Flutter 3.50.0 defaults, so a Flutter upgrade cannot change them unnoticed. Android 7.0 or newer |
| Backups | `allowBackup="false"`, `fullBackupContent="false"`, `data_extraction_rules.xml` excludes everything | A copied session would sign a new phone in. Android 12+ also uses this file for phone-to-phone transfer |
| Code shrinking | R8 on (`isMinifyEnabled`, `isShrinkResources`), rules in `proguard-rules.pro` | Smaller download. CI checks that R8 produced `mapping.txt` |
| API address | Must be `--dart-define=API_BASE_URL=https://…/api/`. The build refuses HTTP, local addresses and `ALLOW_LOCAL_API` | A release can never talk to a development API |
| Signing | The owner's upload key from `android/key.properties`. Without that file the bundle is **unsigned**, never signed with the debug key | See below |

## Version numbers

`pubspec.yaml` has `version: <name>+<code>`, for example `1.0.0+1`.
- Every bundle uploaded to Play needs a **higher code**: raise `+N` by one for each upload, in both apps separately.
- The name is what people see: raise it for each public release.

## Signing (owner)

Play App Signing is recommended. Google keeps the app signing key, and the owner keeps only an **upload key**.

1. The owner creates the upload key on their own computer, for example:
   ```sh
   keytool -genkeypair -v -keystore upload.jks -keyalg RSA -keysize 4096 -validity 10000 -alias upload
   ```
2. Next to it, in the app's `android/` folder, create `key.properties`:
   ```properties
   storeFile=../upload.jks
   storePassword=…
   keyAlias=upload
   keyPassword=…
   ```
   `android/.gitignore` already ignores `key.properties`, `*.jks` and `*.keystore`.
3. Keep both files and the passwords in a password manager, with an offline copy. If the upload key is lost, Play support can reset it, but that takes days.
4. Build:
   ```sh
   flutter build appbundle --release --dart-define=API_BASE_URL=https://<api host>/api/
   ```

Signing in CI (key as a repository secret, in a workflow that only the owner can start) is a later step. It is not in pull requests.

## Local build check (7 December 2026)

The Android build had never actually run: GitHub CI does not run on this repository, and no local build had been made. The first local build found a defect in both apps' `android/app/build.gradle.kts`, and it is fixed:
- **Defect:** the signing block used `java.util.Properties()` inline. In a Gradle Kotlin script, `java` there means the project's `java` extension, not the Java package, so the script did not compile.
- **Fix:** the file now imports `java.util.Properties`.

After the fix, on the development PC (JDK 17, Android SDK 36), at `main` 78e9bd1 plus this fix:

| Build | Customer | Rider |
|---|---|---|
| `flutter build apk --debug` | PASS (customer built with `--dart-define=MAP_PROVIDER=protomaps`) | PASS |
| `flutter build appbundle --release --dart-define=API_BASE_URL=https://api.example.invalid/api/` (as `.github/workflows/mobile.yml`) | PASS, 55.7 MB, unsigned | PASS, 55.3 MB, unsigned |
| Release without `API_BASE_URL` | Refused by the release guard, as intended | — |

**Not done:** installing these builds on a phone. The emulator works: WHPX is usable, checked on 2026-12-08. The earlier note that virtualisation was off was wrong.

## Still needed before Play

| Item | Roadmap | Needs |
|---|---|---|
| Final application IDs (currently `com.example.tayarak_*`) and the Kotlin package move | F6a | Owner decision D6 |
| Adaptive icons and splash screens from the brand artwork | F6c | Final artwork (`docs/BRAND.md`) |
| Crash reporting with personal data removed | F6e | Hosting decision (GlitchTip) or Firebase |
| Privacy policy URL, data-safety answers, support contact | F6g | Owner and legal review |
| A test on real phones (Android 7, a recent Android, a low-memory phone) | F9 | Devices |
