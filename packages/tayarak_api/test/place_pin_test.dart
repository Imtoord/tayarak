import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/map/place_pin.dart';

void main() {
  const door = LatLng(27.5661, 30.8118);

  for (final size in [40.0, 56.0]) {
    testWidgets('the tip of a pin $size wide stands on its place', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      await tester.pumpWidget(
        MaterialApp(
          home: FlutterMap(
            options: const MapOptions(initialCenter: door, initialZoom: 17),
            children: [
              MarkerLayer(
                markers: [placePin(door, label: 'مكان الباب', size: size)],
              ),
            ],
          ),
        ),
      );
      final pin = tester.getRect(find.byIcon(Icons.location_on));
      final place = tester.getCenter(find.byType(FlutterMap));
      expect(pin.size, Size.square(size));
      expect(pin.center.dx, closeTo(place.dx, 0.1));
      // The drawing of this icon ends 22 of its 24 parts from the top.
      expect(pin.top + size * 22 / 24, closeTo(place.dy, 0.1));
      expect(find.bySemanticsLabel('مكان الباب'), findsOneWidget);
      semantics.dispose();
    });
  }
}
