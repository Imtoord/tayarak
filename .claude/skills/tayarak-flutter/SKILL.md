---
name: tayarak-flutter
description: Use for changes to the Tayarak Flutter apps (apps/customer, apps/rider) or the shared Dart package packages/tayarak_api, including screens, localization, accessibility and Android release settings.
---

# Tayarak Flutter

- Pinned toolchain only: `export PATH=/d/tayarak-toolchain/flutter/bin:$PATH FLUTTER_ROOT='D:\tayarak-toolchain\flutter' PUB_CACHE='D:\tayarak-toolchain\pub-cache'` (the global Flutter is too old).
- Shared screens and the API client live in `packages/tayarak_api/lib`; both apps re-export them. Design tokens and `tayarakTheme()` are in `ui.dart` (red #E60012, gold #FFC20E never as text on light backgrounds).
- Every user-visible string goes through `tr('<Arabic text>')`; add the English to `l10n/en_a.dart`, `en_b.dart` or the app's `l10n_en.dart`. The l10n audit tests fail on a missing one. Wrap names inside sentences with `isolate()`/`joinNames()`.
- Western digits everywhere; server instants through `serverMoment()`/`cairoMoment()`; amounts through `egp()`.
- Tap targets ≥ 48 dp, labels on every icon button, no overflow at 200 % text and 360 px. Add the screen to `test/tour_test.dart` (Arabic and English).
- Live vs sandbox: never show a sandbox-only action on a live order; gated features say they are unavailable, never fake success.
- Release: `API_BASE_URL` must be HTTPS; no `SIMULATED_POSITION`/`ALLOW_LOCAL_API` in release; application IDs and icons wait for owner decisions (D6, logo).

## Check (from each package directory)
```bash
dart format --output=none --set-exit-if-changed lib test && flutter analyze --no-pub && flutter test --no-pub
```
