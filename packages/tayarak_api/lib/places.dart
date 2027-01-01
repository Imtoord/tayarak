part of 'tayarak_api.dart';

// Places by their names (docs/production/PLACES.md), from our own server: nobody else hears what a customer types.

/// A street, a village, a mosque, a shop… that has the name which was typed, or that a point on the map is at.
class FoundPlace {
  const FoundPlace({
    required this.name,
    required this.kind,
    required this.latitude,
    required this.longitude,
    this.other,
    this.meters,
  });
  factory FoundPlace.fromJson(Json value) {
    final at = Coordinate.fromObject(value);
    final meters = value['meters'], other = value['other'];
    return FoundPlace(
      name: value['name'] as String,
      kind: value['kind'] as String,
      other: other is String && other.trim().isNotEmpty ? other : null,
      latitude: at.latitude,
      longitude: at.longitude,
      meters: meters is num ? meters.round() : null,
    );
  }
  final String name;

  /// The name that was typed, where the place is shown under another one: «شارع المحطة» is «شارع الجيش» today.
  final String? other;

  /// STREET, VILLAGE, MOSQUE, SHOP… A kind this app does not know is a place like any other.
  final String kind;

  /// The place itself; the middle of a street.
  final double latitude, longitude;

  /// How far it is from where the customer asked, in a straight line.
  final int? meters;
}

extension PlaceCalls on TayarakApi {
  /// The places of a region whose name begins like [text], the best first. Null when it could not be asked: the map and
  /// the customer's own words still work, so a search is never a reason to stop.
  Future<List<FoundPlace>?> findPlaces(
    String regionId,
    String text, {
    Coordinate? near,
  }) async {
    try {
      final answer = jsonObject(
        await _request(
          'POST',
          'map/places',
          body: {
            'regionId': regionId,
            'text': text,
            if (near != null) ...{'lat': near.latitude, 'lng': near.longitude},
          },
        ),
      );
      return objects(answer['places']).map(FoundPlace.fromJson).toList();
    } catch (_) {
      return null;
    }
  }

  /// What a point on the map is called; null when nothing with a name is near it, or when it could not be asked.
  Future<FoundPlace?> placeNear(String regionId, Coordinate at) async {
    try {
      final answer = jsonObject(
        await _request(
          'POST',
          'map/places/near',
          body: {'regionId': regionId, 'lat': at.latitude, 'lng': at.longitude},
        ),
      );
      return FoundPlace.fromJson(jsonObject(answer['place']));
    } catch (_) {
      return null;
    }
  }
}
