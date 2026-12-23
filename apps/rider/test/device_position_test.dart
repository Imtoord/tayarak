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
  final fixes = StreamController<Position>.broadcast();
  final status = StreamController<ServiceStatus>.broadcast();
  Position? first;
  @override
  bool get supported => true;
  @override
  Future<bool> serviceEnabled() async => enabled;
  @override
  Future<LocationPermission> checkPermission() async => permission;
  @override
  Future<LocationPermission> requestPermission() async => permission;
  LocationSettings? settings;
  @override
  Stream<Position> positions(LocationSettings settings) {
    this.settings = settings;
    return fixes.stream;
  }

  @override
  Future<Position> current(LocationSettings settings) async =>
      first ?? (throw TimeoutException('no fix'));
  @override
  Stream<ServiceStatus> serviceStatus() => status.stream;
}

Position at(double lat, double lng, {bool mocked = false}) => Position(
  latitude: lat,
  longitude: lng,
  timestamp: DateTime.utc(2026, 12, 7),
  accuracy: 5,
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
