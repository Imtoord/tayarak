import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:tayarak_rider/device_position.dart';

/// A stand-in for Android's GPS. Only tests use it; the app always uses [PositionSource].
class FakeSource extends PositionSource {
  FakeSource({
    this.enabled = true,
    this.permission = LocationPermission.whileInUse,
  });
  bool enabled;
  LocationPermission permission;

  /// Whether the Rider allowed only the approximate place, and what they choose when the phone asks again.
  bool approximate = false;
  bool? chosen;

  /// How often the phone asked the Rider for the permission.
  int asked = 0;
  final fixes = StreamController<Position>.broadcast();
  final status = StreamController<ServiceStatus>.broadcast();
  Position? first;
  @override
  bool get supported => true;

  /// While set, the phone takes its time to say whether the GPS is on.
  Completer<void>? held;
  @override
  Future<bool> serviceEnabled() async {
    await held?.future;
    return enabled;
  }

  @override
  Future<LocationPermission> checkPermission() async => permission;
  @override
  Future<LocationPermission> requestPermission() async {
    asked++;
    approximate = chosen ?? approximate;
    return permission;
  }

  @override
  Future<bool> onlyApproximate() async => approximate;

  /// What the stream was asked for, and every single reading.
  LocationSettings? settings;
  final singles = <LocationSettings>[];
  @override
  Stream<Position> positions(LocationSettings settings) {
    this.settings = settings;
    return fixes.stream;
  }

  /// While set, a single reading waits for it.
  Completer<Position>? slow;
  @override
  Future<Position> current(LocationSettings settings) async {
    singles.add(settings);
    final slow = this.slow;
    if (slow != null) return slow.future;
    return first ?? (throw TimeoutException('no fix'));
  }

  @override
  Stream<ServiceStatus> serviceStatus() => status.stream;
}

Position at(
  double lat,
  double lng, {
  bool mocked = false,
  double accuracy = 5,
}) => Position(
  latitude: lat,
  longitude: lng,
  timestamp: DateTime.utc(2026, 12, 7),
  accuracy: accuracy,
  altitude: 0,
  altitudeAccuracy: 0,
  heading: 0,
  headingAccuracy: 0,
  speed: 0,
  speedAccuracy: 0,
  isMocked: mocked,
);

void main() {
  late FakeSource source;
  late List<String> sent;
  late int lost;
  late DateTime now;
  DevicePosition make() => DevicePosition(
    (lat, lng) async => sent.add('$lat,$lng'),
    onLost: () => lost++,
    source: source,
    clock: () => now,
  );

  setUp(() {
    source = FakeSource();
    sent = [];
    lost = 0;
    now = DateTime.utc(2026, 12, 7, 10);
  });

  test(
    'refuses to start without GPS or permission, and sends nothing',
    () async {
      source.enabled = false;
      expect(await make().start(), contains('GPS'));
      source
        ..enabled = true
        ..permission = LocationPermission.deniedForever;
      final device = make();
      expect(await device.start(), isNotNull);
      expect(device.running, isFalse);
      expect(sent, isEmpty);
    },
  );

  test('a Rider standing still keeps reporting: no distance filter, a fix every 15 seconds', () async {
    final device = make();
    expect(await device.start(), isNull);
    expect(source.settings?.distanceFilter, 0);
    expect(
      (source.settings as AndroidSettings).intervalDuration,
      const Duration(seconds: 15),
    );
    await device.stop();
  });
  test('sends the first fix, then at most one every 30 seconds, and never a faked one', () async {
    source.first = at(30.0444, 31.2357);
    final device = make();
    expect(await device.start(), isNull);
    expect(sent, ['30.0444,31.2357']);
    source.fixes.add(at(30.045, 31.236));
    await pumpEventQueue();
    expect(sent, hasLength(1), reason: 'within 30 seconds');
    now = now.add(const Duration(seconds: 31));
    source.fixes.add(at(30.046, 31.237, mocked: true));
    await pumpEventQueue();
    expect(sent, hasLength(1), reason: 'a mocked position is never sent');
    source.fixes.add(at(30.047, 31.238));
    await pumpEventQueue();
    expect(sent.last, '30.047,31.238');
    expect(device.lastSent, now);
    await device.stop();
  });

  test(
    'on the move a position goes out every 10 seconds, standing still every 30',
    () async {
      source.first = at(30.0444, 31.2357);
      final device = make();
      await device.start();
      Future<void> fix(int seconds, double lat) async {
        now = now.add(Duration(seconds: seconds));
        source.fixes.add(at(lat, 31.2357));
        await pumpEventQueue();
      }

      await fix(5, 30.0454);
      expect(sent, hasLength(1), reason: '110 metres on, but too soon');
      await fix(5, 30.0464);
      expect(sent.last, '30.0464,31.2357');
      // Stopped: the last place the customer sees is where the Rider stands, and it is only repeated to stay fresh.
      await fix(10, 30.0465);
      await fix(10, 30.0464);
      expect(sent, hasLength(2));
      await fix(10, 30.0465);
      expect(sent, hasLength(3), reason: '30 seconds since the last one');
      await device.stop();
    },
  );

  test("the Rider's own map knows the newest reading, sent or not", () async {
    source.first = at(30.0444, 31.2357);
    final device = make();
    expect(device.here, isNull);
    await device.start();
    now = now.add(const Duration(seconds: 3));
    source.fixes.add(at(30.0447, 31.2357));
    await pumpEventQueue();
    expect([device.here?.latitude, sent.length], [30.0447, 1]);
    source.first = at(30.0449, 31.2357);
    await device.refresh();
    expect([device.here?.latitude, sent.length], [30.0449, 1]);
    source.fixes.add(at(31, 31, mocked: true));
    await pumpEventQueue();
    expect(device.here?.latitude, 30.0449, reason: 'a faked place is no place');
    now = now.add(const Duration(seconds: 61));
    expect(device.here, isNull, reason: 'an old reading says nothing');
    await device.stop();
    await device.refresh();
    expect(device.here, isNull);
  });

  test(
    'stops and says so when the GPS is switched off while sharing',
    () async {
      final device = make();
      await device.start();
      expect(device.running, isTrue);
      source.status.add(ServiceStatus.disabled);
      await pumpEventQueue();
      expect([device.running, lost], [false, 1]);
      now = now.add(const Duration(minutes: 1));
      source.fixes.add(at(30.05, 31.24));
      await pumpEventQueue();
      expect(sent, isEmpty, reason: 'nothing is sent after the loss');
    },
  );

  test('stops and says so when the position stream fails or ends', () async {
    final device = make();
    await device.start();
    source.fixes.addError(Exception('provider gone'));
    await pumpEventQueue();
    expect([device.running, lost], [false, 1]);
    await device.start();
    await source.fixes.close();
    await pumpEventQueue();
    expect([device.running, lost], [false, 2]);
  });

  test('a stop by the Rider is not reported as a loss', () async {
    final device = make();
    await device.start();
    await device.stop();
    source.status.add(ServiceStatus.disabled);
    await pumpEventQueue();
    expect([device.running, lost], [false, 0]);
  });

  test(
    'knows when sharing started and that the phone gives a faked position',
    () async {
      source.first = at(30.0444, 31.2357, mocked: true);
      final device = make();
      expect(device.since, isNull);
      await device.start();
      expect(device.since, now);
      expect([device.faked, sent.isEmpty], [true, true]);
      source.fixes.add(at(30.045, 31.236));
      await pumpEventQueue();
      expect([device.faked, sent.length], [false, 1]);
      await device.stop();
      expect(device.since, isNull);
    },
  );

  test('a single reading is a new one and ends by itself; the stream keeps its pace', () async {
    source.first = at(30.0444, 31.2357);
    final device = make();
    await device.start();
    await device.refresh();
    await device.sendNow();
    expect(source.singles, hasLength(3));
    const soon = Duration(seconds: 5);
    for (final one in source.singles.cast<AndroidSettings>()) {
      // Android answers with a place it already has when that is younger than the interval or the greatest age.
      expect(one.intervalDuration, lessThanOrEqualTo(soon));
      expect(one.maxUpdateAge, isNotNull);
      expect(one.maxUpdateAge, lessThanOrEqualTo(soon));
      expect(one.timeLimit, isNotNull, reason: "the phone's own request ends");
      expect(one.timeLimit, lessThanOrEqualTo(soon));
    }
    final stream = source.settings as AndroidSettings;
    expect(stream.intervalDuration, const Duration(seconds: 15));
    expect(stream.timeLimit, isNull, reason: 'it would end the stream');
    await device.stop();
  });

  test(
    'no reading begins or counts after the reception was switched off',
    () async {
      final device = make();
      final slow = source.slow = Completer<Position>();
      final starting = device.start();
      await pumpEventQueue();
      expect(source.singles, hasLength(1));
      await device.stop();
      slow.completeError(TimeoutException('no fix'));
      expect(await starting, isNull);
      expect(source.singles, hasLength(1), reason: 'no other one begins');
      // Switched on again: a reading asked for before that says nothing about now.
      source.slow = null;
      await device.start();
      final old = source.slow = Completer<Position>();
      final asked = device.sendNow();
      await pumpEventQueue();
      await device.stop();
      source.slow = null;
      await device.start();
      old.complete(at(30.0444, 31.2357));
      await asked;
      expect([device.here, sent.length], [null, 0]);
      await device.stop();
    },
  );

  test(
    'sharing does not begin when the reception was switched off meanwhile',
    () async {
      source.first = at(30.0444, 31.2357);
      final held = source.held = Completer<void>();
      final device = make();
      final starting = device.start(ask: false);
      await device.stop();
      held.complete();
      expect(await starting, isNull);
      expect(device.running, isFalse);
      expect([source.settings, source.singles, sent], [null, [], []]);
    },
  );

  test('two starts at once are one sharing, and one stop ends it', () async {
    final device = make();
    await Future.wait([device.start(ask: false), device.start()]);
    expect(device.running, isTrue);
    await device.stop();
    expect(source.fixes.hasListener, isFalse);
    expect(source.status.hasListener, isFalse);
  });

  test('a rough reading that may be the last good place is no move', () async {
    source.first = at(30.0444, 31.2357);
    final device = make();
    await device.start();
    Future<void> fix(int seconds, double lat, double accuracy) async {
      now = now.add(Duration(seconds: seconds));
      source.fixes.add(at(lat, 31.2357, accuracy: accuracy));
      await pumpEventQueue();
    }

    // 400 metres away, but it may be wrong by 500: the arrow and the customer's marker stay.
    await fix(15, 30.048, 500);
    expect(device.here?.latitude, 30.0444);
    expect(sent, ['30.0444,31.2357']);
    // The last good place goes out again at the usual time, so that it does not grow old.
    await fix(16, 30.0482, 500);
    expect(sent, ['30.0444,31.2357', '30.0444,31.2357']);
    source.first = at(30.048, 31.2357, accuracy: 500);
    await device.sendNow();
    expect(sent.last, '30.0444,31.2357');
    expect(sent, hasLength(3));
    // A better one counts at once.
    await fix(31, 30.0455, 20);
    expect(device.here?.latitude, 30.0455);
    expect(sent.last, '30.0455,31.2357');
    await device.stop();
  });

  test(
    'after two minutes without a better one the rough reading is taken',
    () async {
      source.first = at(30.0444, 31.2357);
      final device = make();
      await device.start();
      for (var seconds = 15; seconds < 120; seconds += 15) {
        now = now.add(const Duration(seconds: 15));
        source.fixes.add(at(30.048, 31.2357, accuracy: 500));
        await pumpEventQueue();
        expect(
          device.here?.latitude,
          30.0444,
          reason: 'after $seconds seconds',
        );
        expect(sent.toSet(), {'30.0444,31.2357'});
      }
      now = now.add(const Duration(seconds: 15));
      source.fixes.add(at(30.048, 31.2357, accuracy: 500));
      await pumpEventQueue();
      expect(
        device.here?.latitude,
        30.048,
        reason: 'an old place is untrue too',
      );
      expect(sent.last, '30.048,31.2357');
      now = now.add(const Duration(seconds: 15));
      source.fixes.add(at(30.049, 31.2357, accuracy: 500));
      await pumpEventQueue();
      expect(sent.last, '30.049,31.2357', reason: 'no worse than the last one');
      await device.stop();
    },
  );

  test('a rough reading farther away than its own error is a move', () async {
    source.first = at(30.0444, 31.2357);
    final device = make();
    await device.start();
    now = now.add(const Duration(seconds: 15));
    source.fixes.add(at(30.048, 31.2357, accuracy: 100));
    await pumpEventQueue();
    expect([device.here?.latitude, sent.last], [30.048, '30.048,31.2357']);
    await device.stop();
  });

  test('nothing better than a rough first reading: it is taken', () async {
    source.first = at(30.0444, 31.2357, accuracy: 900);
    final device = make();
    await device.start();
    expect(
      [device.here?.latitude, sent],
      [
        30.0444,
        ['30.0444,31.2357'],
      ],
    );
    await device.stop();
  });

  test('the approximate place is not enough: asked for once more, then it says what to switch on', () async {
    source
      ..approximate = true
      ..first = at(30.0444, 31.2357);
    final device = make();
    expect(await device.start(), contains('الموقع الدقيق'));
    expect([device.running, source.asked, sent.length], [false, 1, 0]);
    // This time the Rider allows it.
    source.chosen = false;
    expect(await device.start(), isNull);
    expect([device.running, source.asked, sent.length], [true, 2, 1]);
    await device.stop();
  });

  test(
    'sharing that starts by itself never asks for the precise place',
    () async {
      source.approximate = true;
      final device = make();
      expect(await device.start(ask: false), contains('الموقع الدقيق'));
      expect([device.running, source.asked], [false, 0]);
    },
  );

  test('no second place goes out while one is still on its way', () async {
    final open = <Completer<void>>[];
    final device = DevicePosition(
      (lat, lng) {
        sent.add('$lat,$lng');
        return (open..add(Completer<void>())).last.future;
      },
      source: source,
      clock: () => now,
    );
    await device.start();
    Future<void> fix(double lat) async {
      now = now.add(const Duration(seconds: 12));
      source.first = at(lat, 31.2357);
      source.fixes.add(source.first!);
      await pumpEventQueue();
    }

    await fix(30.0444);
    await fix(30.0464);
    unawaited(device.sendNow());
    await pumpEventQueue();
    expect(sent, ['30.0444,31.2357'], reason: 'the first one is still open');
    open.single.complete();
    await pumpEventQueue();
    await fix(30.0484);
    expect(sent, ['30.0444,31.2357', '30.0484,31.2357']);
    open.last.complete();
    await device.stop();
  });

  test("a slow network does not hold the Rider's own arrow back", () async {
    source.first = at(30.0444, 31.2357);
    final open = Completer<void>();
    var sends = 0;
    final device = DevicePosition(
      (_, _) => ++sends == 1 ? Future.value() : open.future,
      source: source,
      clock: () => now,
    );
    await device.start();
    now = now.add(const Duration(seconds: 12));
    source.first = at(30.0464, 31.2357);
    unawaited(device.refresh());
    await pumpEventQueue();
    now = now.add(const Duration(seconds: 5));
    source.first = at(30.0469, 31.2357);
    unawaited(device.refresh());
    await pumpEventQueue();
    expect([device.here?.latitude, sends], [30.0469, 2]);
    open.complete();
    await device.stop();
  });

  test('warns when nothing reached the service since sharing started', () {
    final start = DateTime.utc(2026, 12, 7, 10);
    DateTime after(int minutes) => start.add(Duration(minutes: minutes));
    expect(staleSharingNote(null, after(1), since: start), isNull);
    expect(
      staleSharingNote(null, after(3), since: start),
      contains('لسه ماوصلش'),
    );
    // A position from the shift before says nothing about this one.
    final before = start.subtract(const Duration(hours: 3));
    expect(staleSharingNote(before, after(1), since: start), isNull);
    expect(
      staleSharingNote(before, after(3), since: start),
      contains('لسه ماوصلش'),
    );
    expect(
      staleSharingNote(after(2), after(7), since: start),
      contains('5 دقيقة'),
    );
    expect(
      staleSharingNote(after(2), after(2), since: start, faked: true),
      contains('موقع وهمي'),
    );
  });

  test('warns when no position reached the service for two minutes', () {
    final sent = DateTime.utc(2026, 12, 7, 10);
    expect(staleSharingNote(null, sent), isNull);
    expect(
      staleSharingNote(sent, sent.add(const Duration(seconds: 119))),
      isNull,
    );
    expect(
      staleSharingNote(sent, sent.add(const Duration(minutes: 5))),
      contains('5 دقيقة'),
    );
  });
}
