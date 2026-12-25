import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import 'package:tayarak_api/counts.dart';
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

  /// Whether the Rider allowed this app only an approximate place; false where the phone does not say.
  Future<bool> onlyApproximate() async {
    try {
      return await Geolocator.getLocationAccuracy() ==
          LocationAccuracyStatus.reduced;
    } on Exception {
      return false;
    }
  }

  /// With the location switched off, Android answers a request for a place by asking the person to switch it on.
  Future<void> askToSwitchOn() async {
    try {
      await current(
        AndroidSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: const Duration(minutes: 1),
        ),
      );
    } on Exception {
      // They said no, or the place takes long: whether it is on is asked again.
    }
  }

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
/// - At most one position every 5 seconds is passed on while somebody waits for this Rider ([awaited]), every 15
///   seconds otherwise, and one every 30 seconds while the Rider stands still (less than 25 metres): the customer sees a
///   move, and a stop, soon after it happens. None goes out while another one is still on its way, so an older place
///   never arrives after a newer one.
/// - [here] is the phone's newest reading for the Rider's own map. It stays on the phone. [last] is the same place also
///   after a while without readings; [age] says how old it is, so the map can say so.
/// - A rough reading that may well be the last good place ([_vague]) is no move: that place stays, here and for the
///   customer, for [goodFor] at most.
/// - The precise place is needed. A phone that allows only the approximate one is asked once more ([start]).
/// - If the GPS is switched off or the position stream fails while sharing, sharing stops and [onLost] is called, so
///   the screen says that no position is being sent instead of still showing the Rider as reachable (phase 4).
class DevicePosition {
  DevicePosition(
    this.send, {
    this.onLost,
    this.onPlace,
    this.awaited,
    this.source = const PositionSource(),
    DateTime Function()? clock,
  }) : clock = clock ?? DateTime.now;
  final Future<void> Function(double latitude, double longitude) send;
  final void Function()? onLost;

  /// A new reading is in [here].
  final void Function()? onPlace;

  /// Whether the Rider has work in hand, whose customer follows them.
  final bool Function()? awaited;
  final PositionSource source;
  final DateTime Function() clock;
  StreamSubscription<Position>? _subscription;
  StreamSubscription<ServiceStatus>? _service;
  DateTime? _last, _since, _hereAt, _goodAt;
  Position? _sent, _here;
  bool _faked = false, _refreshing = false, _sending = false;

  /// Counts every start and stop: what was asked for before the last one changes nothing any more.
  int _turn = 0;

  /// How long a reading says where the phone is, for the Rider's own map.
  static const hereFor = Duration(seconds: 60);

  /// How long the last good place stands for rough readings that may be the same place.
  static const goodFor = Duration(minutes: 2);

  /// Where the phone is now, or null when it is not sharing or its last reading is old or faked.
  Position? get here {
    final at = _hereAt;
    return running && at != null && clock().difference(at) <= hereFor
        ? _here
        : null;
  }

  /// The last place this phone read while sharing, however old; null when there was none.
  Position? get last => running ? _here : null;

  /// How long ago [last] was read well; null without one.
  Duration? get age => switch (_goodAt) {
    final at? when running => clock().difference(at),
    _ => null,
  };

  /// When the last position was accepted by the service, for the "last sent" line.
  DateTime? get lastSent => _last;

  /// When this sharing started; null while it is off.
  DateTime? get since => _since;

  /// The phone's newest position is a faked one (a "mock location" app), so it was not sent.
  bool get faked => _faked;

  static bool get supported => const PositionSource().supported;
  bool get running => _subscription != null;

  /// For one reading now. Android answers with a place it already has when that is younger than the interval or the
  /// greatest age, so both are short. The time limit ends the phone's own request too.
  static final _single = AndroidSettings(
    accuracy: LocationAccuracy.high,
    intervalDuration: const Duration(seconds: 1),
    maxUpdateAge: const Duration(seconds: 1),
    timeLimit: const Duration(seconds: 5),
  );

  Future<bool> _switchedOn() => source.serviceEnabled().timeout(
    const Duration(seconds: 15),
    onTimeout: () => false,
  );

  /// Until the location is on or the Rider said no: not until the phone found a place, which may take a minute.
  Future<void> _askToSwitchOn() async {
    final done = Completer<void>();
    void end() {
      if (!done.isCompleted) done.complete();
    }

    final look = Timer.periodic(const Duration(milliseconds: 500), (_) async {
      if (await _switchedOn()) end();
    });
    unawaited(
      source.askToSwitchOn().then((_) => end(), onError: (Object _) => end()),
    );
    await done.future;
    look.cancel();
  }

  /// Whether [start] would have nothing to ask the Rider for.
  Future<bool> ready() async {
    try {
      return source.supported &&
          [
            LocationPermission.whileInUse,
            LocationPermission.always,
          ].contains(await source.checkPermission()) &&
          !await source.onlyApproximate() &&
          await _switchedOn();
    } on Exception {
      return false;
    }
  }

  /// Asks Android for precise location while the app is in use, and to switch the phone's location on. Returns a message to show when it cannot start.
  ///
  /// With [ask] false (resuming on its own), Android's permission prompt is never shown: without the permission, or
  /// with only the approximate place, it only returns the message.
  Future<String?> start({bool ask = true}) async {
    if (!source.supported) return tr('تحديد الموقع متاح على أندرويد بس.');
    final before = _turn;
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
    if (await source.onlyApproximate()) {
      // Asked again, Android offers the precise place.
      if (ask) await source.requestPermission();
      if (!ask || await source.onlyApproximate()) {
        return tr(
          'التطبيق واخد إذن بمكان تقريبي بس. شغّل «الموقع الدقيق» من إعدادات التطبيق، في إذن الموقع.',
        );
      }
    }
    if (!await _switchedOn()) {
      if (ask) await _askToSwitchOn();
      if (!ask || !await _switchedOn()) {
        return tr('شغّل الـ GPS من إعدادات الموبايل الأول.');
      }
    }
    // Switched off, or started by another call, while the phone was being asked: that holds.
    if (before != _turn) return null;
    final stopped = stop(), turn = _turn;
    await stopped;
    if (turn != _turn) return null;
    // Never a time limit here: it would end the stream.
    final settings = AndroidSettings(
      accuracy: LocationAccuracy.high,
      // No distance filter: a Rider waiting in one place must still report, or dispatch sees a stale position
      // (older than the region's limit) and neither offers nor lets them accept. [_pass] holds back what is too much.
      distanceFilter: 0,
      intervalDuration: const Duration(seconds: 5),
      foregroundNotificationConfig: ForegroundNotificationConfig(
        notificationTitle: tr('طيارك المندوب • بتستقبل عروض'),
        notificationText: tr('بنشارك موقعك لحد ما تقفل الاستقبال.'),
        notificationChannelName: tr('مشاركة الموقع'),
        enableWakeLock: false,
        setOngoing: true,
      ),
    );
    _since = clock();
    _subscription = source
        .positions(settings)
        .listen(_pass, onError: (Object _) => _lose(), onDone: _lose);
    _service = source.serviceStatus().listen((status) {
      if (status == ServiceStatus.disabled) _lose();
    }, onError: (Object _) {});
    // Sharing runs from here on. The first place may take a while indoors, and nobody waits for it.
    unawaited(sendNow());
    return null;
  }

  /// The place as the phone measures it now, or null when it finds none (the stream sends the next one when it
  /// comes). The phone cannot be told to give a reading up, so each try is short: the one under way when sharing
  /// stops ends by itself soon after, and no other one begins.
  Future<Position?> _read(int tries) async {
    final turn = _turn;
    for (var i = 0; i < tries && turn == _turn; i++) {
      try {
        final fix = await source.current(_single);
        return turn == _turn ? fix : null;
      } on TimeoutException {
        continue;
      } on Exception {
        break;
      }
    }
    return null;
  }

  /// A newer reading while the Rider looks at the trip's map. One at a time; the limits of [_pass] still hold. It
  /// does not wait for the network, so the Rider's own arrow keeps moving on a slow one.
  Future<void> refresh() async {
    if (!running || _refreshing) return;
    _refreshing = true;
    try {
      final fix = await _read(2);
      if (fix != null) unawaited(_pass(fix));
    } finally {
      _refreshing = false;
    }
  }

  /// One position now, past the time limits: the app came back to the front and the service may hold an old one.
  Future<void> sendNow() async {
    if (!running) return;
    final fix = await _read(4);
    if (fix != null) await _pass(fix, force: true);
  }

  Future<void> _pass(Position p, {bool force = false}) async {
    if (!running) return;
    final now = clock(), good = _here;
    _faked = p.isMocked;
    // A faked position is never sent, and no place for the map.
    if (p.isMocked) return;
    final vague = good != null && _vague(p, good, now);
    final place = vague ? good : p;
    if (good?.timestamp.isAfter(p.timestamp) != true) {
      _here = place;
      _hereAt = now;
      if (!vague) _goodAt = now;
      onPlace?.call();
    }
    final last = _last, sent = _sent;
    if (!force && last != null) {
      final still = sent != null && _metres(sent, place) < 25;
      final apart = still
          ? 30
          : awaited?.call() ?? false
          ? 5
          : 15;
      // The phone's readings are not to the second: one just before its time counts.
      if (now.difference(last).inMilliseconds < apart * 1000 - 500) return;
    }
    if (_sending) return;
    _sending = true;
    _last = now;
    final turn = _turn;
    try {
      await send(place.latitude, place.longitude);
      if (turn == _turn) _sent = place;
    } on Exception {
      if (turn == _turn) _last = null; // Try again with the next fix.
    } finally {
      _sending = false;
    }
  }

  /// Whether [p] says nothing against the last good place: it is rough, worse than that one and not farther away
  /// than it may be wrong (Android means two out of three readings by its accuracy, so twice that). After [goodFor] without a better one it counts, because an old place is untrue too.
  bool _vague(Position p, Position good, DateTime now) {
    final at = _goodAt;
    return p.accuracy > 60 &&
        p.accuracy > good.accuracy &&
        at != null &&
        now.difference(at) < goodFor &&
        _metres(good, p) <= p.accuracy * 2;
  }

  static double _metres(Position a, Position b) => Geolocator.distanceBetween(
    a.latitude,
    a.longitude,
    b.latitude,
    b.longitude,
  );

  /// The GPS went away while sharing: stop, and let the screen say so.
  Future<void> _lose() async {
    if (!running) return;
    await stop();
    onLost?.call();
  }

  Future<void> stop() async {
    _turn++;
    final positions = _subscription, service = _service;
    _subscription = null;
    _service = null;
    _last = _since = _hereAt = _goodAt = null;
    _here = _sent = null;
    _faked = false;
    await positions?.cancel();
    await service?.cancel();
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
    'آخر موقع وصل من {time}. لو فضل كده مش هتجيلك عروض: اتأكد من النت والـ GPS.',
    {'time': minutesText(minutes)},
  );
}
