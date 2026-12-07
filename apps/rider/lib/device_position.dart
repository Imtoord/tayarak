import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:tayarak_api/l10n.dart';

/// The Rider's real position (roadmap F4c), only while they are online and only after they agreed.
///
/// - Android only. Geolocator 14.1.2 (MIT) runs a foreground service with a visible notification while it tracks, so
///   the Rider always sees that their position is shared.
/// - It stops the moment the Rider goes offline, signs out or closes the app. There is no tracking while offline, and
///   no background permission is asked for.
/// - At most one position every 30 seconds, and only after moving 25 metres, is passed on.
class DevicePosition {
  DevicePosition(this.send);
  final Future<void> Function(double latitude, double longitude) send;
  StreamSubscription<Position>? _subscription;
  DateTime? _last;

  static bool get supported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
  bool get running => _subscription != null;

  /// Asks Android for precise location while the app is in use. Returns a message to show when it cannot start.
  Future<String?> start() async {
    if (!supported) return tr('تحديد الموقع متاح على أندرويد بس.');
    if (!await Geolocator.isLocationServiceEnabled().timeout(
      const Duration(seconds: 15),
      onTimeout: () => false,
    )) {
      return tr('شغّل الـ GPS من إعدادات الموبايل الأول.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever ||
        permission == LocationPermission.unableToDetermine) {
      return tr(
        'من غير إذن الموقع مش هتجيلك عروض. تقدر تديه من إعدادات التطبيق.',
      );
    }
    await stop();
    final settings = AndroidSettings(
      accuracy: LocationAccuracy.high,
      distanceFilter: 25,
      intervalDuration: const Duration(seconds: 15),
      foregroundNotificationConfig: ForegroundNotificationConfig(
        notificationTitle: tr('طيارك المندوب • بتستقبل عروض'),
        notificationText: tr('بنشارك موقعك لحد ما تقفل الاستقبال.'),
        notificationChannelName: tr('مشاركة الموقع'),
        enableWakeLock: false,
        setOngoing: true,
      ),
    );
    _subscription = Geolocator.getPositionStream(locationSettings: settings)
        .listen(_pass, onError: (_) {});
    try {
      final first = await Geolocator.getCurrentPosition(
        locationSettings: settings,
      ).timeout(const Duration(seconds: 20));
      await _pass(first, force: true);
    } on Exception {
      /* The stream sends the first fix when it comes. */
    }
    return null;
  }

  Future<void> _pass(Position p, {bool force = false}) async {
    final now = DateTime.now();
    if (!force && _last != null && now.difference(_last!).inSeconds < 30) {
      return;
    }
    if (p.isMocked) return; // A faked position is never sent.
    _last = now;
    try {
      await send(p.latitude, p.longitude);
    } on Exception {
      _last = null; // Try again with the next fix.
    }
  }

  Future<void> stop() async {
    await _subscription?.cancel();
    _subscription = null;
    _last = null;
  }
}
