import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/map/road_ahead.dart';

/// A place [east] and [north] metres from the middle of the town.
LatLng place(double east, double north) =>
    LatLng(27.56 + north / 111195, 30.81 + east / (111195 * 0.88648));

double length(List<LatLng> road) => [
  for (var i = 0; i + 1 < road.length; i++) metersBetween(road[i], road[i + 1]),
].fold(0, (sum, leg) => sum + leg);

void main() {
  // East to the shop, back by the same street, then north to the customer.
  final shop = place(1000, 20), home = place(0, 800);
  final road = [
    place(0, 0),
    place(500, 0),
    place(1000, 0),
    place(500, 0),
    place(0, 0),
    place(0, 800),
  ];

  test('the road starts where the Rider is and keeps what is ahead', () {
    final ahead = roadAhead(road, place(300, 8), until: shop);
    expect(ahead.metersAway, closeTo(8, 0.5));
    expect(ahead.left, isFalse);
    // A few metres off is the reading, not the Rider: they are on the road.
    expect(metersBetween(ahead.points.first, place(300, 0)), lessThan(0.5));
    expect(ahead.at, ahead.points.first);
    expect(ahead.points.skip(1), road.skip(1));
    expect(length(ahead.points), closeTo(700 + 1000 + 800, 5));
  });

  test('the way back on the same street is not taken for the way there', () {
    final there = roadAhead(road, place(700, 0), until: shop);
    expect(length(there.points), closeTo(300 + 1000 + 800, 5));
    // The shop is done: the same place is now on the way to the customer.
    final back = roadAhead(road.sublist(2), place(700, 0), until: home);
    expect(length(back.points), closeTo(700 + 800, 5));
  });

  test(
    'too far for a reading to be wrong, the place read is where they are',
    () {
      final off = roadAhead(road, place(300, 45), until: shop);
      expect(off.left, isFalse);
      expect(off.at, place(300, 45));
      expect(off.points.first, place(300, 45));
    },
  );

  test('on another street the whole road shows and is known to be left', () {
    final off = roadAhead(road, place(300, 90), until: shop);
    expect(off.metersAway, closeTo(90, 1));
    expect(off.left, isTrue);
    expect(off.points, road);
    expect(off.at, place(300, 90));
  });

  test('a road without a length, and no road, are not a crash', () {
    expect(roadAhead(const [], place(0, 0)).points, isEmpty);
    expect(roadAhead([place(0, 0)], place(0, 0)).points, hasLength(1));
    final still = roadAhead([place(0, 0), place(0, 0)], place(0, 5));
    expect(still.metersAway, closeTo(5, 0.5));
    expect(metersBetween(still.points.first, place(0, 0)), lessThan(0.5));
  });

  test('an arrow turns by the shorter side', () {
    expect(turnTo(0, 90), closeTo(0.25, 1e-9));
    expect(turnTo(0, 270), closeTo(-0.25, 1e-9));
    // From 350° to 10° it goes on through north.
    expect(turnTo(350 / 360, 10), closeTo(370 / 360, 1e-9));
    expect(turnTo(370 / 360, 350), closeTo(350 / 360, 1e-9));
  });
}
