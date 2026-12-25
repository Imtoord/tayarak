/// The road drawn on a map, measured against someone moving along it.
library;

import 'dart:math';

import 'package:latlong2/latlong.dart';

import 'moving_marker.dart' show metersBetween;

/// The part of a road still ahead of someone, and how far they are from that road.
class RoadAhead {
  const RoadAhead(this.points, this.metersAway, [this.at]);
  final List<LatLng> points;
  final double metersAway;

  /// Where they are: on the road itself while the reading is within [onRoad] of it, otherwise the reading.
  final LatLng? at;

  /// No further than an ordinary GPS reading is wrong between houses.
  static const onRoad = 30.0;

  /// Further than a GPS reading can be wrong: they took another street, and the road from here must be asked for.
  static const offRoad = 60.0;
  bool get left => metersAway > offRoad;
}

/// The part of [road] ahead of [at], starting where they are. Only the way to [until], the next stop, is searched: the
/// way back from it often uses the same street. Someone who [RoadAhead.left] the road sees all of it, unchanged.
RoadAhead roadAhead(List<LatLng> road, LatLng at, {LatLng? until}) {
  if (road.length < 2) return RoadAhead(road, double.infinity, at);
  // Metres east and north of [at]; flat is right at the size of a town.
  const perDegree = 111195.0;
  final perLongitude = perDegree * cos(at.latitudeInRad);
  Point<double> flat(LatLng p) => Point(
    (p.longitude - at.longitude) * perLongitude,
    (p.latitude - at.latitude) * perDegree,
  );
  var last = road.length - 1;
  if (until != null) {
    var nearest = double.infinity;
    for (final (index, place) in road.indexed) {
      final away = metersBetween(place, until);
      if (away < nearest - 1) {
        nearest = away;
        last = index;
      }
    }
  }
  var away = double.infinity, leg = 0;
  var nearest = const Point(0.0, 0.0);
  for (var i = 0; i < max(last, 1); i++) {
    final a = flat(road[i]), b = flat(road[i + 1]), way = b - a;
    final length = way.x * way.x + way.y * way.y;
    final share = length == 0
        ? 0.0
        : (-(a.x * way.x + a.y * way.y) / length).clamp(0.0, 1.0);
    final place = a + way * share;
    final near = place.distanceTo(const Point(0, 0));
    if (near < away) {
      away = near;
      nearest = place;
      leg = i;
    }
  }
  if (away > RoadAhead.offRoad) return RoadAhead(road, away, at);
  final here = away > RoadAhead.onRoad
      ? at
      : LatLng(
          at.latitude + nearest.y / perDegree,
          at.longitude + nearest.x / perLongitude,
        );
  return RoadAhead([here, ...road.skip(leg + 1)], away, here);
}

/// The next direction for an arrow drawn at [turns] (whole turns, which may be past one): [degrees] from north, by the
/// shorter side.
double turnTo(double turns, double degrees) =>
    turns + ((degrees - turns * 360 + 180) % 360 - 180) / 360;
