import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'rides_test.dart' show Seen, json, signedIn;

// Places by their names: what the client sends and how it reads the answers (docs/production/PLACES.md).

void main() {
  const found = {
    'name': 'شارع الجيش',
    'other': 'شارع المحطة',
    'kind': 'STREET',
    'lat': 27.006,
    'lng': 31,
    'meters': 412.4,
  };

  test('asks for the places of a name, and reads them as they come', () async {
    final seen = Seen();
    final api = await signedIn(
      seen,
      (_) => json({
        'places': [
          found,
          {...found, 'other': ' ', 'kind': 'NEW', 'meters': null},
        ],
      }),
    );
    final places = await api.findPlaces(
      'r1',
      'المحطة',
      near: Coordinate(27, 31),
    );
    expect(seen.last.method, 'POST');
    expect(seen.last.url.toString(), endsWith('/api/map/places'));
    expect(seen.body, {
      'regionId': 'r1',
      'text': 'المحطة',
      'lat': 27.0,
      'lng': 31.0,
    });
    final [street, other] = places!;
    expect(
      (street.name, street.other, street.kind, street.meters),
      ('شارع الجيش', 'شارع المحطة', 'STREET', 412),
    );
    expect((street.latitude, street.longitude), (27.006, 31.0));
    expect((other.other, other.kind, other.meters), (null, 'NEW', null));
    await api.findPlaces('r1', 'المحطة');
    expect(seen.body.keys, ['regionId', 'text']);
    api.close();
  });

  test('asks what a point is called', () async {
    final seen = Seen();
    Object? place = {...found, 'other': null};
    final api = await signedIn(seen, (_) => json({'place': place}));
    expect((await api.placeNear('r1', Coordinate(27, 31)))!.name, 'شارع الجيش');
    expect(seen.last.url.toString(), endsWith('/api/map/places/near'));
    expect(seen.body, {'regionId': 'r1', 'lat': 27.0, 'lng': 31.0});
    place = null;
    expect(await api.placeNear('r1', Coordinate(27, 31)), isNull);
    api.close();
  });

  test('a search that fails is null and never an error', () async {
    Object? body = {'places': <Object?>[]};
    var status = 200;
    final api = await signedIn(Seen(), (_) => json(body, status));
    expect(await api.findPlaces('r1', 'x'), isEmpty);
    for (final bad in [
      null,
      {'places': null},
      {
        'places': ['street'],
      },
      {
        'places': [
          {...found, 'name': 5},
        ],
      },
      {
        'places': [
          {...found, 'lat': 95},
        ],
      },
    ]) {
      body = bad;
      expect(await api.findPlaces('r1', 'x'), isNull, reason: '$bad');
    }
    // An older service has no such route, and a busy one may refuse.
    for (status in [404, 429, 500]) {
      expect(await api.findPlaces('r1', 'x'), isNull, reason: '$status');
      expect(await api.placeNear('r1', Coordinate(27, 31)), isNull);
    }
    api.close();
  });
}
