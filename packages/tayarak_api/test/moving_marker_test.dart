import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/map/moving_marker.dart';

/// About 111 metres north for every 0.001 of latitude.
LatLng north(double meters) => LatLng(27.5661 + meters / 111000, 30.8118);

void main() {
  Widget map(LatLng at, {bool still = false}) => MaterialApp(
    home: MediaQuery(
      data: MediaQueryData(
        size: const Size(400, 600),
        disableAnimations: still,
      ),
      child: FlutterMap(
        options: MapOptions(initialCenter: north(0), initialZoom: 15),
        children: [
          MovingMarker(at: at, child: const Icon(Icons.delivery_dining)),
        ],
      ),
    ),
  );
  LatLng shown(WidgetTester tester) =>
      tester.widget<MarkerLayer>(find.byType(MarkerLayer)).markers.single.point;
  void near(LatLng at, LatLng expected, {String? reason}) =>
      expect(metersBetween(at, expected), lessThan(0.5), reason: reason);

  testWidgets('a Rider who stopped is not seen moving on', (tester) async {
    await tester.pumpWidget(map(north(0)));
    await tester.pumpWidget(map(north(200)));
    await tester.pump(MovingMarker.glide ~/ 2);
    expect(metersBetween(shown(tester), north(0)), greaterThan(1));
    await tester.pump(MovingMarker.glide ~/ 2);
    near(shown(tester), north(200), reason: 'there within the glide');
    // The next readings are ten seconds apart and say the same place, give or take what a phone gets wrong.
    for (final wobble in [8.0, -6.0, 11.0, -12.0, 3.0]) {
      await tester.pumpWidget(map(north(200 + wobble)));
      for (var second = 0; second < 10; second++) {
        await tester.pump(const Duration(seconds: 1));
        near(shown(tester), north(200), reason: 'standing still');
      }
    }
  });

  testWidgets('a slow walk is shown once it adds up', (tester) async {
    await tester.pumpWidget(map(north(0)));
    await tester.pumpWidget(map(north(12)));
    await tester.pumpAndSettle();
    near(shown(tester), north(0));
    await tester.pumpWidget(map(north(24)));
    await tester.pumpAndSettle();
    near(shown(tester), north(24));
  });

  testWidgets('without animations the marker is there at once', (tester) async {
    await tester.pumpWidget(map(north(0), still: true));
    await tester.pumpWidget(map(north(300), still: true));
    await tester.pump();
    near(shown(tester), north(300));
  });
}
