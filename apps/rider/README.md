# Rider Flutter simulation

Interactive flutter_map, offline synthetic streets, multi-order stops, simulated movement, explicit timed offer acceptance, stale/offline and cancellation freeze controls. A separate connected account screen reads real authorized APIs and explicitly accepts sandbox offers; admin and rider share the authoritative backend route. No device GPS or financial workflow. The public demo remains independent local playback. See [connected scope and simulation](../../docs/CONNECTED_CLIENTS.md).

From this directory: `flutter pub get --enforce-lockfile`, `flutter analyze`, `flutter test`, `flutter run -d chrome --web-port 3101`. Android SDK/device required for `flutter run -d <device-id>` or `flutter build apk --debug`. See [Slice A scope/evidence](../../docs/SLICE_A.md).
