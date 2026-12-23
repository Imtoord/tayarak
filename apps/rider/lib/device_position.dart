import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:tayarak_api/l10n.dart';

/// Where positions come from: Android's GPS through Geolocator, or a stand-in in tests. Production never uses a
/// stand-in, and a faked (mocked) position is still refused below.
class PositionSource {
  const PositionSource();
  bool get supported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
  Future<bool> serviceEnabled() => Geolocator.isLocationServiceEnabled();
  Future<LocationPermission> checkPermission() => Geolocator.checkPermission();
  Future<LocationPermission> requestPermission() =>
      Geolocator.requestPermission();
  Stream<Position> positions(LocationSettings settings) =>
      Geolocator.getPositionStream(locationSettings: settings);
  Future<Position> current(LocationSettings settings) =>
      Geolocator.getCurrentPosition(locationSettings: settings);
  Stream<ServiceStatus> serviceStatus() => Geolocator.getServiceStatusStream();
}

/// The Rider's real position (roadmap F4c), only while they are online and only after they agreed.
///
/// - Android only. Geolocator 14.1.2 (MIT) runs a foreground service with a visible notification while it tracks, so
///   the Rider always sees that their position is shared.
/// - It stops the moment the Rider goes offline, signs out or closes the app. There is no tracking while offline, and
///   no background permission is asked for: the foreground service (FOREGROUND_SERVICE_LOCATION, declared in the
///   manifest) keeps positions coming while the app is in the background, as long as Android keeps the app alive.
/// - Back in front while online, the screen restarts sharing without a prompt if Android stopped it ([start] with
///   `ask: false`), and sends one position at once ([sendNow]) (QA 1.0.0 B3).
/// - At most one position every 10 seconds is passed on, and one every 30 seconds while the Rider stands still (less
///   than 25 metres): the customer sees a move, and a stop, soon after it happens.
/// - [here] is the phone's newest reading for the Rider's own map. It stays on the phone.
/// - If the GPS is switched off or the position stream fails while sharing, sharing stops and [onLost] is called, so
///   the screen says that no position is being sent instead of still showing the Rider as reachable (phase 4).
class DevicePosition {
  DevicePosition(
    this.send, {
    this.onLost,
    this.source = const PositionSource(),
    DateTime Function()? clock,
  }) : clock = clock ?? DateTime.now;
  final Future<void> Function(double latitude, double longitude) send;
  final void Function()? onLost;
  final PositionSource source;
  final DateTime Function() clock;
  StreamSubscription<Position>? _subscription;
  StreamSubscription<ServiceStatus>? _service;
  DateTime? _last, _since, _hereAt;
  Position? _sent, _here;
  bool _faked = false, _refreshing = false;

  /// How long a reading says where the phone is, for the Rider's own map.
  static const hereFor = Duration(seconds: 60);

  /// Where the phone is now, or null when it is not sharing or its last reading is old or faked.
  Position? get here {
    final at = _hereAt;
    return running && at != null && clock().difference(at) <= hereFor
        ? _here
        : null;
  }

  /// When the last position was accepted by the service, for the "last sent" line.
  DateTime? get lastSent => _last;

  /// When this sharing started; null while it is off.
  DateTime? get since => _since;

  /// The phone's newest position is a faked one (a "mock location" app), so it was not sent.
  bool get faked => _faked;

  static bool get supported => const PositionSource().supported;
  bool get running => _subscription != null;

  AndroidSettings? _settings;

  /// Asks Android for precise location while the app is in use. Returns a message to show when it cannot start.
  ///
  /// With [ask] false (resuming on its own), Android's permission prompt is never shown: without the permission it
  /// only returns the message.
  Future<String?> start({bool ask = true}) async {
    if (!source.supported) return tr('تحديد الموقع متاح على أندرويد بس.');
    if (!await source.serviceEnabled().timeout(
      const Duration(seconds: 15),
      onTimeout: () => false,
    )) {
      return tr('شغّل الـ GPS من إعدادات الموبايل الأول.');
    }
    var permission = await source.checkPermission();
    if (permission == LocationPermission.denied && ask) {
      permission = await source.requestPermission();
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
      // No distance filter: a Rider waiting in one place must still report, or dispatch sees a stale position
      // (older than the region's limit) and neither offers nor lets them accept. [_pass] holds back what is too much.
      distanceFilter: 0,
      intervalDuration: const Duration(seconds: 15),
      foregroundNotificationConfig: ForegroundNotificationConfig(
        notificationTitle: tr('طيارك المندوب • بتستقبل عروض'),
        notificationText: tr('بنشارك موقعك لحد ما تقفل الاستقبال.'),
        notificationChannelName: tr('مشاركة الموقع'),
        enableWakeLock: false,
        setOngoing: true,
      ),
    );
    _settings = settings;
    _since = clock();
    _subscription = source
        .positions(settings)
        .listen(_pass, onError: (Object _) => _lose(), onDone: _lose);
    _service = source.serviceStatus().listen((status) {
      if (status == ServiceStatus.disabled) _lose();
    }, onError: (Object _) {});
    try {
      final first = await source
          .current(settings)
          .timeout(const Duration(seconds: 20));
      await _pass(first, force: true);
    } on Exception {
      /* The stream sends the first fix when it comes. */
    }
    return null;
  }

  /// A newer reading while the Rider looks at the trip's map. One at a time; the limits of [_pass] still hold.
  Future<void> refresh() async {
    final settings = _settings;
    if (!running || settings == null || _refreshing) return;
    _refreshing = true;
    try {
      await _pass(
        await source.current(settings).timeout(const Duration(seconds: 10)),
      );
    } on Exception {
      /* The stream sends the next fix when it comes. */
    } finally {
      _refreshing = false;
    }
  }

  /// One position now, past the time limits: the app came back to the front and the service may hold an old one.
  Future<void> sendNow() async {
    final settings = _settings;
    if (!running || settings == null) return;
    try {
      final fix = await source
          .current(settings)
          .timeout(const Duration(seconds: 20));
      await _pass(fix, force: true);
    } on Exception {
      /* The stream sends the next fix when it comes. */
    }
  }

  Future<void> _pass(Position p, {bool force = false}) async {
    if (!running) return;
    final now = clock();
    _faked = p.isMocked;
    if (!p.isMocked && _here?.timestamp.isAfter(p.timestamp) != true) {
      _here = p;
      _hereAt = now;
    }
    final last = _last, sent = _sent;
    if (!force && last != null) {
      final still =
          sent != null &&
          Geolocator.distanceBetween(
                sent.latitude,
                sent.longitude,
                p.latitude,
                p.longitude,
              ) <
              25;
      if (now.difference(last).inSeconds < (still ? 30 : 10)) return;
    }
    if (p.isMocked) return; // A faked position is never sent.
    _last = now;
    try {
      await send(p.latitude, p.longitude);
      _sent = p;
    } on Exception {
      _last = null; // Try again with the next fix.
    }
  }

  /// The GPS went away while sharing: stop, and let the screen say so.
  Future<void> _lose() async {
    if (!running) return;
    await stop();
    onLost?.call();
  }

  Future<void> stop() async {
    await _subscription?.cancel();
    await _service?.cancel();
    _subscription = null;
    _service = null;
    _settings = null;
    _last = null;
    _since = null;
    _hereAt = null;
    _here = _sent = null;
    _faked = false;
  }
}

/// A warning when sharing runs but nothing reached the service for over two minutes (weak signal, no network, the
/// phone holding back fixes). Dispatch stops offering after the region's limit, so the Rider should know first.
/// [since] is when this sharing started: a position from an earlier one says nothing about now, and none at all since
/// then is worth the same warning. [faked] is said at once, because no waiting helps.
String? staleSharingNote(
  DateTime? lastSent,
  DateTime now, {
  DateTime? since,
  bool faked = false,
}) {
  if (faked) {
    return tr(
      'الموبايل شغّال بموقع وهمي، فموقعك مش بيتبعت ومش هتجيلك عروض. اقفل برنامج الموقع الوهمي.',
    );
  }
  final sent = lastSent != null && since != null && lastSent.isBefore(since)
      ? null
      : lastSent;
  final from = sent ?? since;
  if (from == null) return null;
  final minutes = now.difference(from).inMinutes;
  if (minutes < 2) return null;
  if (sent == null) {
    return tr(
      'موقعك لسه ماوصلش للخدمة، فمش هتجيلك عروض. اتأكد من النت والـ GPS، وجرّب في مكان مكشوف.',
    );
  }
  return tr(
    'آخر موقع وصل من {n} دقيقة. لو فضل كده مش هتجيلك عروض: اتأكد من النت والـ GPS.',
    {'n': minutes},
  );
}
