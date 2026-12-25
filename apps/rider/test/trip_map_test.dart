import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/map/moving_marker.dart' show metersBetween;
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_rider/rider_design.dart' show mapRiderBlue;
import 'package:tayarak_rider/rider_map.dart';

import 'device_position_test.dart' show FakeSource;
import 'resilience_test.dart' show RiderService, press;

/// A reading taken on the move, or standing still at [speed] 0.
Position reading(
  double lat,
  double lng, {
  double heading = 0,
  double speed = 0,
}) => Position(
  latitude: lat,
  longitude: lng,
  timestamp: DateTime.utc(2026, 12, 23),
  accuracy: 5,
  altitude: 0,
  altitudeAccuracy: 0,
  heading: heading,
  headingAccuracy: 0,
  speed: speed,
  speedAccuracy: 0,
);

void phone(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

/// The Rider on the map; the button that turns it has the same picture.
final arrowIcon = find.descendant(
  of: find.byType(FlutterMap),
  matching: find.byIcon(Icons.navigation),
);

void main() {
  for (final size in const [Size(320, 640), Size(360, 640), Size(390, 844)]) {
    testWidgets(
      'no stop is under the card or the round buttons at ${size.width.toInt()} px',
      (tester) async {
        phone(tester, size);
        final s = RiderService()..offerOpen = false;
        await s.show(tester);
        final covers = [
          tester.getRect(find.byTooltip('خلّي اتجاهك فوق')),
          tester.getRect(find.byTooltip('كل محطات المسار')),
          tester.getRect(
            find
                .ancestor(
                  of: find.text('رايح للمحل'),
                  matching: find.byType(Material),
                )
                .first,
          ),
        ];
        final layer = find.byType(MarkerLayer).first;
        for (final icon in [Icons.home, Icons.storefront]) {
          final pin = Rect.fromCenter(
            center: tester.getCenter(
              find.descendant(of: layer, matching: find.byIcon(icon)),
            ),
            width: 40,
            height: 40,
          );
          for (final cover in covers) {
            expect(pin.overlaps(cover), isFalse, reason: '$icon $pin $cover');
          }
          expect(
            tester.getRect(find.byType(FlutterMap)).contains(pin.center),
            isTrue,
          );
        }
        await s.close(tester);
      },
    );
  }

  for (final (meters, words) in [
    (3640, 'المسار كله 3.6 كم'),
    (637, 'المسار كله 640 متر'),
    (4, null),
  ]) {
    testWidgets('$meters metres left are told as ${words ?? 'nothing'}', (
      tester,
    ) async {
      phone(tester, const Size(390, 844));
      final s = RiderService()
        ..offerOpen = false
        ..roadState = 'AVAILABLE'
        ..road = [
          [30.8085, 27.556],
          [30.82, 27.57],
        ]
        ..meters = meters;
      await s.show(tester);
      expect(find.text('رايح للمحل'), findsOneWidget);
      expect(
        find.textContaining('المسار كله'),
        words == null ? findsNothing : findsOneWidget,
      );
      if (words != null) expect(find.text(words), findsOneWidget);
      await s.close(tester);
    });
  }

  /// The page with this phone sharing its place, as when it comes back in front.
  Future<FakeSource> onTheWay(
    WidgetTester tester,
    RiderService s, {
    bool directions = false,
  }) async {
    phone(tester, const Size(390, 844));
    final gps = FakeSource()..first = reading(27.560, 30.810);
    await s.show(tester, gps: gps, directions: directions);
    for (final state in [
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
      await tester.pumpAndSettle();
    }
    return gps;
  }

  /// The phone reads its place, and the map has had the time to show it.
  Future<void> read(WidgetTester tester, FakeSource gps, Position at) async {
    gps
      ..first = at
      ..fixes.add(at);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(RiderMap.pace);
    await tester.pump();
  }

  LatLng arrow(WidgetTester tester) => tester
      .widget<MarkerLayer>(
        find.ancestor(of: arrowIcon, matching: find.byType(MarkerLayer)),
      )
      .markers
      .single
      .point;

  /// Degrees from north, 0 to 360.
  double turned(WidgetTester tester) =>
      tester
          .widget<AnimatedRotation>(
            find.ancestor(
              of: arrowIcon,
              matching: find.byType(AnimatedRotation),
            ),
          )
          .turns *
      360 %
      360;

  List<LatLng> line(WidgetTester tester) => [
    for (final layer in tester.widgetList<PolylineLayer>(
      find.byType(PolylineLayer),
    ))
      ...layer.polylines.single.points,
  ];

  /// The two states of the round button.
  final closer = find.byTooltip('قرّب الخريطة على مكانك');
  final whole = find.byTooltip('كل محطات المسار');
  MapCamera view(WidgetTester tester) =>
      MapCamera.of(tester.element(find.byType(MarkerLayer).first));

  /// Where the arrow is on the screen, from the middle of the map.
  Offset spot(WidgetTester tester) =>
      tester.getCenter(arrowIcon) - tester.getCenter(find.byType(FlutterMap));

  /// The shop, the customer and the Rider at [me] are all on the map.
  void expectWhole(WidgetTester tester, LatLng me) {
    final seen = view(tester).visibleBounds;
    for (final at in [
      const LatLng(27.556, 30.8085),
      const LatLng(27.57, 30.82),
      me,
    ]) {
      expect(seen.contains(at), isTrue, reason: '$at');
    }
    expect(view(tester).zoom, lessThan(16));
  }

  Future<void> doubleTap(WidgetTester tester, Offset at) async {
    await tester.tapAt(at);
    await tester.pump(const Duration(milliseconds: 60));
    await tester.tapAt(at);
    await tester.pumpAndSettle();
  }

  testWidgets(
    'the trip opens close to the Rider and the map goes with them; one press shows the whole way, the next goes back',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      expect(view(tester).zoom, 16);
      expect(closer, findsNothing);
      await tester.tap(whole);
      await tester.pumpAndSettle();
      expectWhole(tester, const LatLng(27.560, 30.810));
      expect(whole, findsNothing);
      await tester.tap(closer);
      await tester.pumpAndSettle();
      expect(view(tester).zoom, 16);
      final middle = spot(tester);
      expect(middle.distance, lessThan(70), reason: 'near the middle');
      final me = tester.getRect(arrowIcon).inflate(12);
      for (final cover in [
        tester.getRect(whole),
        tester.getRect(find.byTooltip('خلّي اتجاهك فوق')),
        tester.getRect(
          find
              .ancestor(
                of: find.text('رايح للمحل'),
                matching: find.byType(Material),
              )
              .first,
        ),
      ]) {
        expect(me.overlaps(cover), isFalse);
      }
      // 110 metres on: the streets go by under an arrow that keeps its spot, also halfway.
      final next = reading(27.561, 30.810, speed: 8);
      gps
        ..first = next
        ..fixes.add(next);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(RiderMap.pace ~/ 2);
      expect(arrow(tester).latitude, closeTo(27.5605, 0.0001));
      expect((spot(tester) - middle).distance, lessThan(2), reason: 'halfway');
      await tester.pump(RiderMap.pace);
      await tester.pump();
      expect(arrow(tester).latitude, closeTo(27.561, 0.00001));
      expect((spot(tester) - middle).distance, lessThan(2));
      expect(view(tester).zoom, 16);
      // Again: every stop, and closer is offered again.
      await tester.tap(whole);
      await tester.pumpAndSettle();
      expectWhole(tester, const LatLng(27.561, 30.810));
      expect(closer, findsOneWidget);
      await s.close(tester);
    },
  );

  testWidgets(
    'the map goes on with the Rider at the zoom of their fingers, until one finger moves it away',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      final middle = spot(tester);
      final map = tester.getCenter(find.byType(FlutterMap));
      await doubleTap(tester, map + const Offset(-60, 40));
      expect(view(tester).zoom, 17);
      await read(tester, gps, reading(27.5604, 30.810, speed: 8));
      expect((spot(tester) - middle).distance, lessThan(2));
      expect(view(tester).zoom, 17);

      // Two fingers apart, and while they are on the map nothing else moves it.
      final one = await tester.startGesture(map + const Offset(-30, 0));
      final two = await tester.startGesture(map + const Offset(30, 0));
      for (var i = 0; i < 8; i++) {
        await one.moveBy(const Offset(-4, 0));
        await two.moveBy(const Offset(4, 0));
        await tester.pump(const Duration(milliseconds: 16));
      }
      final zoom = view(tester).zoom, held = view(tester).center;
      expect(zoom, greaterThan(17.3));
      await read(tester, gps, reading(27.5608, 30.810, speed: 8));
      expect(view(tester).center, held);
      // The last finger to leave slips a little: still no drag.
      await one.up();
      await two.moveBy(const Offset(9, 3));
      await two.up();
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(RiderMap.pace);
      await tester.pump(const Duration(seconds: 1));
      expect((spot(tester) - middle).distance, lessThan(2));
      expect(view(tester).zoom, closeTo(zoom, 0.05));
      expect(whole, findsOneWidget);

      // One finger moves it away: it stays there until the button is pressed.
      await tester.dragFrom(map, const Offset(0, 120));
      await tester.pumpAndSettle();
      final left = view(tester).center;
      await read(tester, gps, reading(27.564, 30.812, speed: 8));
      expect(view(tester).center, left);
      expect(whole, findsNothing);
      await tester.tap(closer);
      await tester.pumpAndSettle();
      expect((spot(tester) - middle).distance, lessThan(2));
      expect(view(tester).zoom, closeTo(zoom, 0.05), reason: 'at least 16');
      await s.close(tester);
    },
  );

  testWidgets(
    'small readings while standing still move neither the arrow nor the map',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      final centre = view(tester).center;
      for (final (north, east) in const [(2, 2), (-3, 1), (1, -3), (3, 2)]) {
        await read(
          tester,
          gps,
          reading(27.560 + north * 0.000009, 30.810 + east * 0.00001),
        );
        expect(view(tester).center, centre);
        expect(arrow(tester), const LatLng(27.560, 30.810));
      }
      await s.close(tester);
    },
  );

  testWidgets('without animations the map goes with the Rider at once', (
    tester,
  ) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    final s = RiderService()..offerOpen = false;
    final gps = await onTheWay(tester, s);
    await read(tester, gps, reading(27.560, 30.810));
    final middle = spot(tester);
    gps
      ..first = reading(27.561, 30.810, speed: 8)
      ..fixes.add(gps.first!);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(milliseconds: 16));
    expect(arrow(tester), const LatLng(27.561, 30.810));
    expect((spot(tester) - middle).distance, lessThan(2));
    await s.close(tester);
  });

  testWidgets(
    'zoomed by hand with every stop in view, the map waits until the Rider has left it, and keeps the zoom',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      await tester.tap(whole);
      await tester.pumpAndSettle();
      final first = view(tester).zoom;
      // Closer around the arrow itself.
      await doubleTap(tester, tester.getCenter(arrowIcon));
      final zoom = view(tester).zoom, centre = view(tester).center;
      expect(zoom, closeTo(first + 1, 0.01));
      // A little further, still on the map: it stands still.
      await read(tester, gps, reading(27.5602, 30.810, speed: 8));
      expect(view(tester).center, centre);
      // The sheet closes: the zoom of the fingers stays.
      await tester.fling(
        find.byType(StepChips),
        const Offset(0, 120),
        800,
        warnIfMissed: false,
      );
      await tester.pumpAndSettle();
      expect(view(tester).zoom, zoom);
      // Off the map: to the Rider, as close as before.
      await read(tester, gps, reading(27.600, 30.860, speed: 12));
      expect(
        view(tester).visibleBounds.contains(const LatLng(27.600, 30.860)),
        isTrue,
      );
      expect(view(tester).zoom, zoom);
      expect(closer, findsOneWidget);
      // One press: close up.
      await tester.tap(closer);
      await tester.pumpAndSettle();
      expect(view(tester).zoom, 16);
      await read(tester, gps, reading(27.601, 30.861, speed: 12));
      expect(view(tester).zoom, 16);
      expect(spot(tester).distance, lessThan(70));
      await s.close(tester);
    },
  );

  testWidgets(
    'standing still the Rider can look at the customer\'s street; riding on brings the map back',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      await tester.tap(whole);
      await tester.pumpAndSettle();
      final door = tester.getCenter(find.byIcon(Icons.home));
      await doubleTap(tester, door);
      await doubleTap(tester, door);
      const me = LatLng(27.560, 30.810);
      final zoom = view(tester).zoom, centre = view(tester).center;
      expect(view(tester).visibleBounds.contains(me), isFalse);
      await read(tester, gps, reading(27.56001, 30.81001));
      expect(view(tester).center, centre);
      await read(tester, gps, reading(27.561, 30.810, speed: 8));
      expect(
        view(tester).visibleBounds.contains(const LatLng(27.561, 30.810)),
        isTrue,
      );
      expect(view(tester).zoom, zoom);
      await s.close(tester);
    },
  );

  testWidgets('a trip opened again and a finished step start with the Rider', (
    tester,
  ) async {
    final s = RiderService()..offerOpen = false;
    final gps = await onTheWay(tester, s);
    await read(tester, gps, reading(27.560, 30.810));
    void withRider() {
      expect(view(tester).zoom, greaterThanOrEqualTo(16));
      expect(spot(tester).distance, lessThan(70));
      expect(whole, findsOneWidget);
    }

    await tester.tap(whole);
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('الطلبات والعروض'));
    await tester.pumpAndSettle();
    await press(tester, find.text('افتح الخريطة'));
    withRider();

    await tester.tap(whole);
    await tester.pumpAndSettle();
    await press(tester, find.text('دفعت واستلمت الطلب'));
    await press(tester, find.text('أيوه'));
    expect(find.text('سلّم للعميل'), findsOneWidget);
    withRider();
    await s.close(tester);
  });

  testWidgets(
    'one press gives the map the whole screen; the same button or the back key brings the step back',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      final map = find.byType(FlutterMap);
      final before = tester.getSize(map);
      const full = Size(390, 844);
      Future<void> enlarge() async {
        await tester.tap(find.byTooltip('الخريطة على الشاشة كلها'));
        await tester.pumpAndSettle();
        expect(tester.getSize(map), full);
        expect(find.byType(StepChips), findsNothing);
        expect(find.byType(RiderNavBar), findsNothing);
      }

      expect(before.height, lessThan(700));
      await enlarge();
      // It still goes with the Rider, and says where to.
      await read(tester, gps, reading(27.561, 30.810, speed: 8));
      expect(spot(tester).distance, lessThan(70));
      expect(find.text('رايح للمحل').hitTestable(), findsOneWidget);
      await tester.tap(find.byTooltip('رجّع تفاصيل الخطوة'));
      await tester.pumpAndSettle();
      expect(tester.getSize(map), before);
      expect(find.byType(StepChips), findsOneWidget);
      await enlarge();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(tester.getSize(map), before, reason: 'the back key');
      // At the shop the step's button is needed: the sheet is back by itself.
      await enlarge();
      await read(tester, gps, reading(27.5561, 30.8085, speed: 3));
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();
      expect(find.byType(StepChips), findsOneWidget);
      await s.close(tester);
    },
  );

  testWidgets(
    'the direction button turns the map: the way ahead is up, also after a turn; again puts north up',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      await read(tester, gps, reading(27.560, 30.811, heading: 90, speed: 8));
      expect(view(tester).rotation, 0);
      await tester.tap(find.byTooltip('خلّي اتجاهك فوق'));
      await tester.pumpAndSettle();
      // The arrow on the screen: its own turn and the map's.
      double up() => (turned(tester) + view(tester).rotation + 180) % 360 - 180;
      expect(view(tester).rotation, closeTo(270, 1));
      expect(up(), closeTo(0, 1));
      // More of the way ahead than of the way behind.
      expect(spot(tester).dy, greaterThan(20));
      await read(tester, gps, reading(27.561, 30.811, heading: 0, speed: 8));
      expect(up(), closeTo(0, 1));
      expect(view(tester).rotation % 360, closeTo(0, 1));
      await read(tester, gps, reading(27.561, 30.810, heading: 270, speed: 8));
      expect(up(), closeTo(0, 1));
      await tester.tap(find.byTooltip('خلّي الشمال فوق'));
      await tester.pumpAndSettle();
      expect(view(tester).rotation % 360, closeTo(0, 0.01));
      expect(turned(tester), closeTo(270, 1));
      await s.close(tester);
    },
  );

  testWidgets('the screen stays on while the trip\'s map is open, only then', (
    tester,
  ) async {
    const channel = MethodChannel('tayarak/notices');
    final lit = <Object?>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (
      call,
    ) async {
      if (call.method == 'keepScreenOn') lit.add(call.arguments);
      return null;
    });
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        channel,
        null,
      ),
    );
    final s = RiderService()..offerOpen = false;
    await onTheWay(tester, s);
    expect(lit, [true]);
    await tester.tap(find.byTooltip('الطلبات والعروض'));
    await tester.pumpAndSettle();
    expect(lit, [true, false]);
    await press(tester, find.text('افتح الخريطة'));
    expect(lit, [true, false, true]);
    await s.close(tester);
    expect(lit, [true, false, true, false]);
  });

  testWidgets(
    'without new readings the last place stays, grey, and the map says so',
    (tester) async {
      phone(tester, const Size(390, 844));
      var now = DateTime.now();
      final s = RiderService()..offerOpen = false;
      final gps = FakeSource()..first = reading(27.560, 30.810);
      await s.show(tester, gps: gps, clock: () => now);
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
        await tester.pumpAndSettle();
      }
      await read(tester, gps, reading(27.560, 30.810));
      final weak = find.textContaining('إشارة الـ GPS ضعيفة');
      expect(weak, findsNothing);
      Color? around() =>
          (tester
                      .widget<Container>(
                        find
                            .ancestor(
                              of: arrowIcon,
                              matching: find.byType(Container),
                            )
                            .first,
                      )
                      .decoration
                  as BoxDecoration?)
              ?.color;
      expect(around(), mapRiderBlue);
      // In a tunnel: nothing new for 40 seconds, then for minutes.
      gps.first = null;
      for (final wait in [40, 300]) {
        now = now.add(Duration(seconds: wait));
        await tester.pump(const Duration(seconds: 1));
        await tester.pump();
        expect(weak.hitTestable(), findsOneWidget);
        expect(arrow(tester), const LatLng(27.560, 30.810));
        expect(around(), isNot(mapRiderBlue));
      }
      // Out again.
      await read(tester, gps, reading(27.561, 30.810, speed: 8));
      expect(weak, findsNothing);
      expect(around(), mapRiderBlue);
      await s.close(tester);
    },
  );

  testWidgets('without a place of the Rider the button shows every stop', (
    tester,
  ) async {
    phone(tester, const Size(390, 844));
    final s = RiderService()..offerOpen = false;
    await s.show(tester);
    expect(closer, findsNothing);
    await tester.tap(whole);
    await tester.pumpAndSettle();
    final fitted = view(tester);
    await tester.dragFrom(
      tester.getCenter(find.byType(FlutterMap)),
      const Offset(60, 90),
    );
    await tester.pumpAndSettle();
    expect(metersBetween(view(tester).center, fitted.center), greaterThan(100));
    await tester.tap(whole);
    await tester.pumpAndSettle();
    expect(metersBetween(view(tester).center, fitted.center), lessThan(1));
    expect(view(tester).zoom, closeTo(fitted.zoom, 0.001));
    await s.close(tester);
  });

  testWidgets('two turning fingers zoom the map but never turn it', (
    tester,
  ) async {
    final s = RiderService()..offerOpen = false;
    final gps = await onTheWay(tester, s);
    await read(tester, gps, reading(27.560, 30.810));
    final map = tester.getCenter(find.byType(FlutterMap));
    final before = view(tester).zoom;
    Offset arm(int degrees) =>
        Offset.fromDirection(degrees * math.pi / 180, 40.0 + degrees);
    final one = await tester.startGesture(map + arm(0));
    final two = await tester.startGesture(map - arm(0));
    for (var degrees = 5; degrees <= 45; degrees += 5) {
      await one.moveTo(map + arm(degrees));
      await two.moveTo(map - arm(degrees));
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(view(tester).zoom, greaterThan(before + 0.5));
    expect(view(tester).rotation, 0);
    await one.up();
    await two.up();
    await tester.pumpAndSettle();
    expect(view(tester).rotation, 0);
    await s.close(tester);
  });

  testWidgets(
    'an order accepted during a trip opens the map with its stop on it',
    (tester) async {
      phone(tester, const Size(360, 800));
      const stop = LatLng(27.62, 30.87);
      final s = RiderService()
        ..secondLat = stop.latitude
        ..secondLng = stop.longitude;
      await s.show(tester, map: true);
      expect(view(tester).visibleBounds.contains(stop), isFalse);
      await tester.tap(find.byIcon(Icons.notifications_active_outlined));
      await tester.pumpAndSettle();
      await tester.dragUntilVisible(
        find.text('اقبل الطلب'),
        find.byType(ListView),
        const Offset(0, -150),
      );
      await press(tester, find.text('اقبل الطلب'));
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(view(tester).visibleBounds.contains(stop), isTrue);
      expect(
        view(tester).visibleBounds.contains(const LatLng(27.556, 30.8085)),
        isTrue,
      );
      await s.close(tester);
    },
  );

  testWidgets("the Rider's arrow is where the phone is, and turns with it", (
    tester,
  ) async {
    final s = RiderService()..offerOpen = false;
    final gps = await onTheWay(tester, s);
    await read(tester, gps, reading(27.560, 30.810));
    expect(
      metersBetween(arrow(tester), const LatLng(27.560, 30.810)),
      lessThan(1),
    );
    await read(tester, gps, reading(27.562, 30.812, heading: 45, speed: 8));
    expect(
      metersBetween(arrow(tester), const LatLng(27.562, 30.812)),
      lessThan(1),
    );
    expect(turned(tester), closeTo(45, 0.1));
    // Standing still the phone gives no direction: the arrow keeps the last one.
    await read(tester, gps, reading(27.56203, 30.81203));
    expect(turned(tester), closeTo(45, 0.1));
    // A phone that never gives one: the way it went, here west.
    await read(tester, gps, reading(27.56203, 30.809));
    expect(turned(tester), closeTo(270, 1));
    // Off the map: it follows.
    await read(tester, gps, reading(27.600, 30.860, heading: 90, speed: 12));
    final camera = MapCamera.of(tester.element(arrowIcon));
    expect(camera.visibleBounds.contains(const LatLng(27.600, 30.860)), isTrue);
    await s.close(tester);
  });

  testWidgets(
    'on the way, one press shows the customer and the Rider together',
    (tester) async {
      // Only the customer is left, and the service has no place of this phone yet: the map starts at their door.
      final s = RiderService()
        ..offerOpen = false
        ..paid = true;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      await tester.tap(whole);
      await tester.pumpAndSettle();
      final seen = MapCamera.of(tester.element(arrowIcon)).visibleBounds;
      expect(seen.contains(const LatLng(27.560, 30.810)), isTrue);
      expect(seen.contains(const LatLng(27.57, 30.82)), isTrue);
      await s.close(tester);
    },
  );

  testWidgets(
    'the road starts at the Rider and stays while the service has none',
    (tester) async {
      // North by the shop (27.556, 30.8085), then on to the customer.
      final s = RiderService()
        ..offerOpen = false
        ..roadState = 'AVAILABLE'
        ..road = [
          [30.8085, 27.550],
          [30.8085, 27.556],
          [30.82, 27.57],
        ];
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.553, 30.80852));
      // A couple of metres beside the road is on it: the arrow and the line are on the street, not in the houses.
      expect(arrow(tester), const LatLng(27.553, 30.8085));
      expect(line(tester).first, const LatLng(27.553, 30.8085));
      expect(line(tester).skip(1), const [
        LatLng(27.556, 30.8085),
        LatLng(27.57, 30.82),
      ]);
      // The service lost the place, or its road server is away: the same road, without a warning.
      for (final state in ['STALE', 'UNAVAILABLE']) {
        s
          ..roadState = state
          ..road = null;
        await s.refresh(tester);
        expect(line(tester), hasLength(3), reason: state);
        expect(find.byIcon(Icons.warning_amber_rounded), findsNothing);
      }
      // Stopped for a review: no road to follow.
      s.roadState = 'FROZEN';
      await s.refresh(tester);
      expect(line(tester), isEmpty);
      expect(
        find.text('المسار متوقف للمراجعة • متبدأش استلام جديد'),
        findsOneWidget,
      );
      await s.close(tester);
    },
  );

  testWidgets(
    'a place that is no longer sent is said on the map too, and sent again from there',
    (tester) async {
      var sent = 0;
      final s = RiderService()
        ..offerOpen = false
        ..roadState = 'AVAILABLE'
        ..road = [
          [30.8085, 27.550],
          [30.8085, 27.556],
          [30.82, 27.57],
        ]
        ..onPosition = () => sent++;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.553, 30.80852));
      final lost = find.textContaining('موقعك مش بيتبعت');
      final send = find.text('ابعت موقعي');
      expect(lost, findsNothing);
      // The GPS goes off and stays off, and the service forgets where the Rider was.
      gps
        ..enabled = false
        ..status.add(ServiceStatus.disabled);
      await tester.pumpAndSettle();
      s
        ..roadState = 'STALE'
        ..road = null;
      await s.refresh(tester);
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(lost.hitTestable(), findsOneWidget);
      expect(send.hitTestable(), findsOneWidget);
      // With the sheet closed for a bigger map as well.
      await tester.tapAt(tester.getTopLeft(find.byType(StepChips)));
      await tester.pumpAndSettle();
      expect(find.text('دفعت واستلمت الطلب'), findsNothing);
      expect(lost.hitTestable(), findsOneWidget);
      gps.enabled = true;
      final before = sent;
      await tester.tap(send);
      await tester.pumpAndSettle();
      expect(sent, before + 1);
      expect(lost, findsNothing);
      await s.close(tester);
    },
  );

  testWidgets(
    'sharing that cannot start by itself says why, without a prompt; the button asks',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      phone(tester, const Size(360, 640));
      final gps = FakeSource()
        ..first = reading(27.560, 30.810)
        ..approximate = true;
      await s.show(tester, gps: gps);
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
        await tester.pumpAndSettle();
      }
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(find.textContaining('موقعك مش بيتبعت'), findsOneWidget);
      expect(find.textContaining('«الموقع الدقيق»'), findsOneWidget);
      expect(gps.asked, 0);
      // Asked again the Rider still allows only the approximate place: the same words, once.
      await press(tester, find.text('ابعت موقعي'));
      expect(gps.asked, 1);
      expect(find.textContaining('«الموقع الدقيق»'), findsOneWidget);
      gps.chosen = false;
      await press(tester, find.text('ابعت موقعي'));
      expect(find.textContaining('موقعك مش بيتبعت'), findsNothing);
      expect(find.textContaining('«الموقع الدقيق»'), findsNothing);
      await s.close(tester);
    },
  );

  testWidgets('without any road the Rider reads why, in their own words', (
    tester,
  ) async {
    phone(tester, const Size(390, 844));
    final s = RiderService()
      ..offerOpen = false
      ..roadState = 'STALE';
    await s.show(tester);
    expect(line(tester), isEmpty);
    expect(find.text('مستنيين موقعك علشان نرسم الطريق'), findsOneWidget);
    s.roadState = 'UNAVAILABLE';
    await s.refresh(tester);
    expect(
      find.text('خط الطريق مش متاح دلوقتي • المحطات على الخريطة صح'),
      findsOneWidget,
    );
    await s.close(tester);
  });

  testWidgets('on another street the road is asked for again at once', (
    tester,
  ) async {
    final s = RiderService()
      ..offerOpen = false
      ..roadState = 'AVAILABLE'
      ..road = [
        [30.8085, 27.550],
        [30.8085, 27.556],
        [30.82, 27.57],
      ];
    final gps = await onTheWay(tester, s);
    // The service draws the road from the last place it has.
    s.onPosition = () => s.road = [
      [30.8060, 27.553],
      [30.8085, 27.556],
      [30.82, 27.57],
    ];
    final before = s.routeReads;
    // 250 metres to the west of it. The first reading after a start is sent at once.
    gps.first = reading(27.553, 30.806);
    for (final state in [
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    // Once for coming back in front, once for the street.
    expect(s.routeReads, before + 2);
    expect(line(tester).first, const LatLng(27.553, 30.806));
    await s.close(tester);
  });

  testWidgets('back on the network, the trip is read again in seconds', (
    tester,
  ) async {
    phone(tester, const Size(390, 844));
    var now = DateTime(2026, 12, 23, 20);
    Future<void> after(int seconds) async {
      now = now.add(Duration(seconds: seconds));
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle(const Duration(milliseconds: 300));
    }

    final s = RiderService()..offerOpen = false;
    final gps = FakeSource()..first = reading(27.560, 30.810);
    await s.show(tester, gps: gps, clock: () => now);
    final lost = find.text('مفيش اتصال بالخدمة. جرّب تاني.');
    s.noNetwork = true;
    await after(16);
    expect(lost, findsOneWidget);
    s.noNetwork = false;
    await after(16);
    expect(lost, findsNothing);
    // A service that answers with an error is not asked that often.
    s.selfStatus = 500;
    await after(16);
    s.selfStatus = 200;
    final reads = s.routeReads;
    await after(16);
    expect(s.routeReads, reads);
    await after(45);
    expect(s.routeReads, reads + 1);
    await s.close(tester);
  });

  testWidgets('the sheet closes for a bigger map and opens again at the shop', (
    tester,
  ) async {
    final s = RiderService()..offerOpen = false;
    final gps = await onTheWay(tester, s);
    double map() => tester.getSize(find.byType(FlutterMap)).height;
    final small = map();
    expect(find.text('دفعت واستلمت الطلب'), findsOneWidget);
    await tester.fling(
      find.byType(StepChips),
      const Offset(0, 120),
      800,
      warnIfMissed: false,
    );
    await tester.pumpAndSettle();
    expect(map(), greaterThan(small + 100));
    expect(find.text('دفعت واستلمت الطلب'), findsNothing);
    expect(find.textContaining('استلم من كشري تجريبي'), findsOneWidget);
    // At the shop's door (27.556, 30.8085) the button is back by itself.
    await read(tester, gps, reading(27.5562, 30.8086));
    await tester.pumpAndSettle();
    expect(find.text('دفعت واستلمت الطلب'), findsOneWidget);
    expect(map(), small);
    // Closed there on purpose, it stays closed.
    await tester.tapAt(tester.getTopLeft(find.byType(StepChips)));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('دفعت واستلمت الطلب'), findsNothing);
    await s.close(tester);
  });

  testWidgets(
    'directions open the maps app, only in a build that allows them',
    (tester) async {
      final links = <String>[];
      // The kinds of link this phone has an app for.
      var apps = {'google.navigation', 'geo'};
      const channel = MethodChannel('plugins.flutter.io/url_launcher');
      final messenger = tester.binding.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        final link = (call.arguments as Map)['url'] as String;
        links.add(link);
        if (!apps.contains(link.split(':').first)) {
          throw PlatformException(code: 'ACTIVITY_NOT_FOUND');
        }
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      phone(tester, const Size(320, 640));
      final without = RiderService()..offerOpen = false;
      await without.show(tester);
      expect(find.byTooltip('وجّهني بتطبيق الخرايط'), findsNothing);
      await without.close(tester);

      final s = RiderService()..offerOpen = false;
      await s.show(tester, directions: true);
      await tester.tap(find.byTooltip('وجّهني بتطبيق الخرايط'));
      await tester.pumpAndSettle();
      // The shop's point, and nothing about the order.
      expect(links, ['google.navigation:q=27.556000,30.808500']);
      apps = {'geo'};
      await tester.tap(find.byTooltip('وجّهني بتطبيق الخرايط'));
      await tester.pumpAndSettle();
      expect(links.last, 'geo:27.556000,30.808500?q=27.556000,30.808500');
      expect(find.text('مفيش تطبيق خرايط على الموبايل.'), findsNothing);
      apps = {};
      await tester.tap(find.byTooltip('وجّهني بتطبيق الخرايط'));
      await tester.pumpAndSettle();
      expect(find.text('مفيش تطبيق خرايط على الموبايل.'), findsOneWidget);
      await s.close(tester);
    },
  );

  testWidgets(
    'with the GPS lost the arrow stays on the last place of this phone, grey',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      await read(tester, gps, reading(27.561, 30.810, speed: 8));
      gps
        ..enabled = false
        ..status.add(ServiceStatus.disabled);
      await tester.pumpAndSettle();
      await s.refresh(tester);
      expect(arrow(tester), const LatLng(27.561, 30.810));
      final around = tester.widget<Container>(
        find.ancestor(of: arrowIcon, matching: find.byType(Container)).first,
      );
      expect((around.decoration as BoxDecoration?)?.color, isNot(mapRiderBlue));
      await s.close(tester);
    },
  );

  testWidgets(
    'the back key from the whole screen fits every stop to the smaller map again',
    (tester) async {
      final s = RiderService()..offerOpen = false;
      final gps = await onTheWay(tester, s);
      await read(tester, gps, reading(27.560, 30.810));
      await tester.tap(whole);
      await tester.pumpAndSettle();
      final before = view(tester);
      await tester.tap(find.byTooltip('الخريطة على الشاشة كلها'));
      await tester.pumpAndSettle();
      expect(view(tester).center, isNot(before.center));
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(view(tester).zoom, closeTo(before.zoom, 0.01));
      expect(metersBetween(view(tester).center, before.center), lessThan(5));
      await s.close(tester);
    },
  );

  testWidgets(
    'the first place of the phone does not take the map from where the Rider put it',
    (tester) async {
      phone(tester, const Size(390, 844));
      final s = RiderService()..offerOpen = false;
      final gps = FakeSource();
      await s.show(tester, gps: gps);
      await tester.dragFrom(
        tester.getCenter(find.byType(FlutterMap)),
        const Offset(60, 90),
      );
      await tester.pumpAndSettle();
      final put = view(tester).center;
      gps.first = reading(27.560, 30.810);
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
        await tester.pumpAndSettle();
      }
      await read(tester, gps, reading(27.560, 30.810));
      expect(gps.fixes.hasListener, isTrue);
      expect(metersBetween(view(tester).center, put), lessThan(1));
      await s.close(tester);
    },
  );
}
