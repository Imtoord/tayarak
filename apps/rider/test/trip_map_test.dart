import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/map/moving_marker.dart';

import 'device_position_test.dart' show FakeSource;
import 'resilience_test.dart' show RiderService;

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

void main() {
  for (final size in const [Size(320, 640), Size(360, 640), Size(390, 844)]) {
    testWidgets(
      'no stop is under the card or the round buttons at ${size.width.toInt()} px',
      (tester) async {
        phone(tester, size);
        final s = RiderService()..offerOpen = false;
        await s.show(tester);
        final covers = [
          tester.getRect(find.byTooltip('تحديث الرحلة والعروض')),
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

  testWidgets("the Rider's arrow is where the phone is, and turns with it", (
    tester,
  ) async {
    phone(tester, const Size(390, 844));
    final gps = FakeSource()..first = reading(27.560, 30.810);
    final s = RiderService()..offerOpen = false;
    await s.show(tester, gps: gps);
    // Back in front: the app shares its position again by itself.
    for (final state in [
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
      await tester.pumpAndSettle();
    }
    LatLng arrow() => tester
        .widget<MarkerLayer>(
          find.ancestor(
            of: find.byIcon(Icons.navigation),
            matching: find.byType(MarkerLayer),
          ),
        )
        .markers
        .single
        .point;
    double turned() {
      final turn = tester
          .widget<Transform>(
            find
                .ancestor(
                  of: find.byIcon(Icons.navigation),
                  matching: find.byType(Transform),
                )
                .first,
          )
          .transform;
      return Offset(turn.entry(0, 0), turn.entry(1, 0)).direction * 180 / pi;
    }

    Future<void> read(Position at) async {
      gps
        ..first = at
        ..fixes.add(at);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(MovingMarker.glide);
      await tester.pump();
    }

    await read(reading(27.560, 30.810));
    expect(metersBetween(arrow(), const LatLng(27.560, 30.810)), lessThan(1));
    await read(reading(27.562, 30.812, heading: 45, speed: 8));
    expect(metersBetween(arrow(), const LatLng(27.562, 30.812)), lessThan(1));
    expect(turned(), closeTo(45, 0.1));
    // Standing still the phone gives no direction: the arrow keeps the last one.
    await read(reading(27.562, 30.812));
    expect(turned(), closeTo(45, 0.1));
    // Off the map: it follows.
    await read(reading(27.600, 30.860, heading: 90, speed: 12));
    final camera = MapCamera.of(tester.element(find.byIcon(Icons.navigation)));
    expect(camera.visibleBounds.contains(const LatLng(27.600, 30.860)), isTrue);
    await s.close(tester);
  });
}
