import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

// Personal rides: what the client sends and how it reads the answers (docs/production/PERSONAL_RIDE.md).

http.Response json(Object? body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json ride([Json change = const {}]) => {
  'id': 'ride-1',
  'code': 'RD42XZ',
  'stage': 'ASSIGNED',
  'version': 2,
  'vehicleType': 'MOTORCYCLE',
  'farePiasters': 2700,
  'pickup': {'text': 'نقطة تجريبية', 'lat': 27.002, 'lng': 31.002},
  'destination': {'text': 'وجهة تجريبية', 'lat': 27.02, 'lng': 31.02},
  'routeMeters': 2826,
  'routeSeconds': 566,
  'createdAt': '2026-12-11T10:00:00.000Z',
  'startCode': '4821',
  'canCancel': true,
  'rider': {'name': 'مندوب تجريبي', 'vehicleType': 'MOTORCYCLE'},
  'riderPosition': {
    'lat': 27.001,
    'lng': 31.001,
    'obtainedAt': '2026-12-11T10:01:00.000Z',
  },
  'etaAt': '2026-12-11T10:05:00.000Z',
  'chatAvailable': false,
  'pollAfterSeconds': 5,
  ...change,
};

class Seen {
  final requests = <http.Request>[];
  http.Request get last => requests.last;
  Json get body => jsonDecode(last.body) as Json;
}

Future<TayarakApi> signedIn(
  Seen seen,
  http.Response Function(http.Request) reply, {
  String role = 'CUSTOMER',
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('auth/me')) {
        return json({'id': 'me', 'role': role, 'displayName': 'تجريبي'});
      }
      seen.requests.add(request);
      return reply(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

void main() {
  test('a closed, failing or odd region status reads as closed', () async {
    final seen = Seen();
    var reply = json({
      'regionId': 'r1',
      'personalRide': true,
      'paused': false,
      'vehicles': ['MOTORCYCLE', 7, 'CAR'],
    });
    final api = await signedIn(seen, (_) => reply);
    final open = await api.rideRegion('r 1');
    expect(seen.last.url.path, '/api/live/rides/regions/r%201/status');
    expect(open.open, isTrue);
    expect(open.vehicles, ['MOTORCYCLE', 'CAR']);
    reply = json({'message': 'off'}, 503);
    expect((await api.rideRegion('r1')).open, isFalse);
    reply = json({'personalRide': 'yes'});
    final odd = await api.rideRegion('r1');
    expect(odd.open, isFalse);
    expect(odd.vehicles, isEmpty);
    api.close();
  });

  test('a fare request carries both points, the consent and its key', () async {
    final seen = Seen();
    final api = await signedIn(
      seen,
      (_) => json({
        'id': 'q' * 25,
        'vehicleType': 'MOTORCYCLE',
        'farePiasters': 2700,
        'routeMeters': 2826,
        'routeSeconds': 566,
        'expiresAt': '2099-01-01T00:00:00.000Z',
        'pickup': {'text': 'أ', 'lat': 27.002, 'lng': 31.002},
        'destination': {'text': 'ب', 'lat': 27.02, 'lng': 31.02},
      }, 201),
    );
    final quote = await api.rideQuote(
      regionId: 'r1',
      vehicle: 'MOTORCYCLE',
      pickup: const RidePoint('أ', 27.002, 31.002),
      destination: const RidePoint('ب', 27.02, 31.02),
      key: 'key-12345678',
    );
    expect(seen.last.method, 'POST');
    expect(seen.last.url.path, '/api/live/rides/quotes');
    expect(seen.last.headers['Idempotency-Key'], 'key-12345678');
    expect(seen.body, {
      'regionId': 'r1',
      'vehicleType': 'MOTORCYCLE',
      'pickupText': 'أ',
      'pickupLat': 27.002,
      'pickupLng': 31.002,
      'destinationText': 'ب',
      'destinationLat': 27.02,
      'destinationLng': 31.02,
      'locationConsent': true,
    });
    expect(quote.farePiasters, 2700);
    expect(quote.expired, isFalse);
    expect(quote.destination.latitude, 27.02);
    api.close();
  });

  test('a trip is read for every vehicle, without words or a key, and a line that cannot be read is no line', () async {
    final seen = Seen();
    Json way(String kind, int fare) => {
      'vehicleType': kind,
      'farePiasters': fare,
      'minFarePiasters': fare - 500,
      'maxFarePiasters': fare + 500,
      'routeMeters': 2826,
      'routeSeconds': 566,
    };
    Object? line = [
      [31.002, 27.002],
      [31.02, 27.02],
    ];
    Object? ways = [way('MOTORCYCLE', 2700), way('CAR', 5000)];
    final api = await signedIn(
      seen,
      (_) => json({'regionId': 'r1', 'line': line, 'vehicles': ways}),
    );
    Future<RidePlan> read() => api.ridePlan(
      regionId: 'r1',
      pickup: const RidePoint('أ', 27.002, 31.002),
      destination: const RidePoint('ب', 27.02, 31.02),
    );
    final plan = await read();
    expect(seen.last.method, 'POST');
    expect(seen.last.url.path, '/api/live/rides/plan');
    expect(seen.last.headers.keys, isNot(contains('Idempotency-Key')));
    expect(seen.body, {
      'regionId': 'r1',
      'pickupLat': 27.002,
      'pickupLng': 31.002,
      'destinationLat': 27.02,
      'destinationLng': 31.02,
    });
    expect(plan.line!.last.latitude, 27.02);
    expect(plan['CAR']!.farePiasters, 5000);
    expect(plan['TUKTUK'], isNull);
    // A newer quote changes its own vehicle only. One without limits leaves one price.
    final after = plan.after(
      RideQuote.fromJson({
        'id': 'q1',
        'vehicleType': 'CAR',
        'farePiasters': 5500,
        'routeMeters': 2900,
        'routeSeconds': 600,
        'expiresAt': '2099-01-01T00:00:00.000Z',
        'pickup': {'text': 'أ', 'lat': 27.002, 'lng': 31.002},
        'destination': {'text': 'ب', 'lat': 27.02, 'lng': 31.02},
      }),
    );
    expect(after.vehicles.map((w) => w.farePiasters), [2700, 5500]);
    expect(after['CAR']!.minFarePiasters, after['CAR']!.maxFarePiasters);
    expect(after.line, plan.line);
    for (final odd in [
      null,
      'line',
      [
        [31.0, 27.0],
      ],
      [
        [31.0, 27.0],
        [31.0, 127.0],
      ],
      [
        [31.0, 27.0],
        [31.0],
      ],
      [
        [31.0, 27.0],
        ['31', 27.0],
      ],
    ]) {
      line = odd;
      expect((await read()).line, isNull, reason: '$odd');
    }
    for (final odd in [
      null,
      [],
      [way('CAR', -1)],
      [
        {...way('CAR', 5000), 'routeSeconds': 'long'},
      ],
    ]) {
      ways = odd;
      await expectLater(read(), throwsA(isA<ApiException>()), reason: '$odd');
    }
    api.close();
  });

  test('a fare with a broken amount, point or time is refused', () async {
    final seen = Seen();
    Json good() => {
      'id': 'q1',
      'vehicleType': 'CAR',
      'farePiasters': 100,
      'routeMeters': 1,
      'routeSeconds': 1,
      'expiresAt': '2099-01-01T00:00:00.000Z',
      'pickup': {'text': 'أ', 'lat': 1, 'lng': 1},
      'destination': {'text': 'ب', 'lat': 2, 'lng': 2},
    };
    var reply = good();
    final api = await signedIn(seen, (_) => json(reply));
    Future<RideQuote> ask() => api.rideQuote(
      regionId: 'r1',
      vehicle: 'CAR',
      pickup: const RidePoint('أ', 1, 1),
      destination: const RidePoint('ب', 2, 2),
      key: 'key-12345678',
    );
    expect((await ask()).farePiasters, 100);
    for (final bad in <Json>[
      {'farePiasters': -1},
      {'farePiasters': '100'},
      {'expiresAt': 'soon'},
      {'pickup': null},
      {
        'destination': {'text': 'ب', 'lat': 91, 'lng': 2},
      },
      {
        'pickup': {'text': 5, 'lat': 1, 'lng': 1},
      },
    ]) {
      reply = {...good(), ...bad};
      await expectLater(
        ask(),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 502)),
        reason: '$bad',
      );
    }
    api.close();
  });

  test('asks for a ride, reads it, lists rides and cancels', () async {
    final seen = Seen();
    final api = await signedIn(
      seen,
      (request) =>
          request.url.path.endsWith('/live/rides') && request.method == 'GET'
          ? json({
              'items': [
                ride(),
                ride({'id': 'ride-0', 'stage': 'CANCELLED'}),
              ],
            })
          : json(ride(), request.method == 'POST' ? 201 : 200),
    );
    final made = await api.requestRide('q1', 'key-12345678');
    expect(seen.last.url.path, '/api/live/rides');
    expect(seen.body, {'quoteId': 'q1'});
    expect(seen.last.headers['Idempotency-Key'], 'key-12345678');
    expect(made.maxFarePiasters, isNull, reason: 'agreed: nothing to raise');
    expect(made.prices, isEmpty);
    expect(made.riderName, 'مندوب تجريبي');
    expect(made.riderPosition!.latitude, 27.001);
    expect(made.etaAt, DateTime.utc(2026, 12, 11, 10, 5));
    expect(made.pollAfter, const Duration(seconds: 5));
    expect(made.open, isTrue);

    final read = await api.ride('ride/1');
    expect(seen.last.url.path, '/api/live/rides/ride%2F1');
    expect(read.canCancel, isTrue);

    final list = await api.rides();
    expect(list.map((r) => r.stage), ['ASSIGNED', 'CANCELLED']);
    expect(list.last.open, isFalse);

    await api.cancelRide('ride-1', 'key-abcdefgh');
    expect(seen.last.url.path, '/api/live/rides/ride-1/cancel');
    expect(seen.body, isEmpty, reason: 'no reason is sent unless given');
    await api.cancelRide('ride-1', 'key-abcdefgh', reason: 'غيرت رأيي');
    expect(seen.body, {'reason': 'غيرت رأيي'});
    api.close();
  });

  test('reads the road of a ride, and nothing at all from a bad one', () async {
    final seen = Seen();
    Object? line = [
      [31.002, 27.002],
      [31, 27.01],
    ];
    var status = 200;
    final api = await signedIn(seen, (_) => json({'line': line}, status));
    final road = await api.rideLine('ride/1');
    expect(seen.last.url.path, '/api/live/rides/ride%2F1/line');
    expect(seen.last.method, 'GET');
    expect(road!.map((at) => (at.latitude, at.longitude)), [
      (27.002, 31.002),
      (27.01, 31.0),
    ]);
    for (final bad in [
      null,
      'line',
      [],
      [
        [31.002, 27.002],
      ],
      [
        [31.002, 27.002],
        [31.002],
      ],
      [
        [31.002, 27.002],
        [31.002, 95],
      ],
      [
        [31.002, 27.002],
        ['31', '27'],
      ],
    ]) {
      line = bad;
      expect(await api.rideLine('ride-1'), isNull, reason: '$bad');
    }
    // An older service has no such route, and a busy one may refuse.
    line = null;
    for (status in [404, 429, 503]) {
      expect(await api.rideLine('ride-1'), isNull, reason: '$status');
    }
    api.close();
  });

  test('reads when the Rider took the ride and when it began', () {
    final started = CustomerRide.fromJson(
      ride({
        'stage': 'STARTED',
        'acceptedAt': '2026-12-11T10:00:30.000Z',
        'startedAt': '2026-12-11T10:06:00.000Z',
      }),
    );
    expect(started.acceptedAt, DateTime.utc(2026, 12, 11, 10, 0, 30));
    expect(started.startedAt, DateTime.utc(2026, 12, 11, 10, 6));
    final older = CustomerRide.fromJson(ride());
    expect((older.acceptedAt, older.startedAt), (null, null));
  });

  test(
    'names a price, raises it and takes one Rider\'s price exactly as shown',
    () async {
      final seen = Seen();
      final searching = ride({
        'stage': 'SEARCHING',
        'rider': null,
        'maxFarePiasters': 4050,
        'prices': [
          {
            'offerId': 'offer/1',
            'riderName': 'محمود',
            'vehicleType': 'MOTORCYCLE',
            'farePiasters': 3000,
            'pickupMeters': 650,
            'pickupSeconds': 180,
            'rating': 5,
            'ratingCount': 12,
          },
          {
            'offerId': 'offer-2',
            'riderName': 'علي',
            'vehicleType': 'MOTORCYCLE',
            'farePiasters': 3200,
            'pickupMeters': 90,
            'pickupSeconds': 30,
            'rating': null,
            'ratingCount': 0,
          },
        ],
      });
      final api = await signedIn(seen, (_) => json(searching, 201));
      final made = await api.requestRide(
        'q1',
        'key-12345678',
        farePiasters: 2200,
      );
      expect(seen.body, {'quoteId': 'q1', 'farePiasters': 2200});
      expect(made.maxFarePiasters, 4050);
      expect(made.prices.map((p) => (p.riderName, p.farePiasters, p.rating)), [
        ('محمود', 3000, 5.0),
        ('علي', 3200, null),
      ]);
      await api.raiseRideFare('ride-1', 2500, 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/ride-1/fare');
      expect(seen.body, {'farePiasters': 2500});
      await api.chooseRidePrice('ride-1', made.prices.first, 'key-12345678');
      expect(
        seen.last.url.path,
        '/api/live/rides/ride-1/offers/offer%2F1/choose',
      );
      expect(seen.body, {'farePiasters': 3000});
      expect(
        () => CustomerRide.fromJson({
          ...searching,
          'prices': [
            {'offerId': 'x', 'farePiasters': -1},
          ],
        }),
        throwsA(isA<ApiException>()),
        reason: 'a broken price is never shown as a number',
      );
      api.close();
    },
  );

  test('never shows an old position or a wild polling time', () {
    final stale = CustomerRide.fromJson(
      ride({'riderPosition': null, 'etaAt': null, 'pollAfterSeconds': 0}),
    );
    expect(stale.riderPosition, isNull);
    expect(stale.etaAt, isNull);
    expect(stale.pollAfter, const Duration(seconds: 3), reason: 'never faster');
    expect(
      CustomerRide.fromJson(ride({'pollAfterSeconds': 9999})).pollAfter,
      const Duration(seconds: 60),
    );
    expect(
      CustomerRide.fromJson(
        ride({
          'riderPosition': {'lat': 200, 'lng': 31},
        }),
      ).riderPosition,
      isNull,
    );
    final searching = CustomerRide.fromJson(
      ride({'stage': 'SEARCHING', 'startCode': null, 'rider': null}),
    );
    expect(searching.riderName, isNull);
    expect(
      () => CustomerRide.fromJson(ride({'farePiasters': null})),
      throwsA(isA<ApiException>()),
    );
  });

  test(
    'the open ride is null when there is none, and when the service says no',
    () async {
      final seen = Seen();
      var reply = json({'ride': null, 'pollAfterSeconds': 5});
      final api = await signedIn(seen, (_) => reply);
      expect(await api.activeRide(), isNull);
      expect(seen.last.url.path, '/api/live/rides/active');
      reply = json({'ride': ride()});
      expect((await api.activeRide())!.id, 'ride-1');
      reply = json({'message': 'off'}, 503);
      expect(await api.activeRide(), isNull);
      // A failure that says nothing about the ride is an error, not «no ride».
      reply = json({'message': 'x'}, 500);
      await expectLater(api.activeRide(), throwsA(isA<ApiException>()));
      await expectLater(api.rideRegion('r1'), throwsA(isA<ApiException>()));
      api.close();
    },
  );

  test(
    'the Rider reads offers and the ride in hand, and sends each step',
    () async {
      final seen = Seen();
      final api = await signedIn(
        seen,
        role: 'RIDER',
        (request) => request.url.path.endsWith('/live/rides/rider')
            ? json({
                'pollAfterSeconds': 5,
                'ride': {
                  ...ride({'stage': 'ARRIVED'}),
                  'commissionPiasters': 405,
                  'earningsPiasters': 2295,
                  'customerName': 'عميل تجريبي',
                  'canRelease': true,
                  'noShowFrom': '2026-12-11T10:10:00.000Z',
                  'chatAvailable': true,
                },
                'offers': [
                  {
                    'id': 'offer-1',
                    'rideId': 'ride-2',
                    'expiresAt': '2099-01-01T00:00:00.000Z',
                    'pickupMeters': 300,
                    'pickupSeconds': 60,
                    'routeMeters': 2826,
                    'routeSeconds': 566,
                    'farePiasters': 2700,
                    'maxFarePiasters': 4050,
                    'proposedPiasters': null,
                    'pickup': {'text': 'أ', 'lat': 27.002, 'lng': 31.002},
                    'destination': {'text': 'ب', 'lat': 27.02, 'lng': 31.02},
                  },
                ],
              })
            : request.url.path.endsWith('/history')
            ? json({
                'items': [
                  {
                    ...ride({'stage': 'COMPLETED'}),
                    'commissionPiasters': 405,
                    'earningsPiasters': 2295,
                  },
                ],
              })
            : json({'ok': true}, 201),
      );
      final home = await api.riderRides();
      expect(home.ride!.farePiasters, 2700);
      expect(home.ride!.customerName, 'عميل تجريبي');
      expect(home.ride!.noShowFrom, DateTime.utc(2026, 12, 11, 10, 10));
      expect(home.offers.single.farePiasters, 2700);
      expect(home.offers.single.maxFarePiasters, 4050);
      expect(home.offers.single.proposedPiasters, isNull);
      expect(home.offers.single.expired, isFalse);
      expect((await api.riderRideHistory()).single.stage, 'COMPLETED');

      await api.acceptRideOffer('offer-1', 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/offers/offer-1/accept');
      expect(seen.body, isEmpty);
      await api.rejectRideOffer('offer-1', 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/offers/offer-1/reject');
      await api.rideArrived('ride-1', 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/ride-1/arrived');
      await api.proposeRidePrice('offer/1', 3000, 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/offers/offer%2F1/propose');
      expect(seen.body, {'farePiasters': 3000});
      await api.startRide('ride-1', 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/ride-1/start');
      expect(seen.body, isEmpty);
      await api.completeRide('ride-1', 2700, 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/ride-1/complete');
      expect(seen.body, {'farePiasters': 2700});
      await api.releaseRide('ride-1', 'عطل', 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/ride-1/release');
      expect(seen.body, {'reason': 'عطل'});
      await api.rideNoShow('ride-1', 'key-12345678');
      expect(seen.last.url.path, '/api/live/rides/ride-1/no-show');
      expect(
        seen.requests
            .skip(2)
            .every((r) => r.headers['Idempotency-Key'] == 'key-12345678'),
        isTrue,
        reason: 'every step carries its key',
      );
      api.close();
    },
  );

  test('a place that was only marked on the map reads in the language of the '
      'person who looks at it', () {
    addTearDown(() => appLanguage.value = AppLanguage.ar);
    final pin = RidePoint(RidePoint.pinOnly, 27, 31);
    expect(pin.shown, 'المكان المحدد على الخريطة');
    appLanguage.value = AppLanguage.en;
    expect(pin.shown, 'The place marked on the map');
    // It is sent the same from every phone, and a person's own words stay as they are.
    expect(pin.text, 'المكان المحدد على الخريطة');
    expect(const RidePoint('جنب البوابة', 27, 31).shown, 'جنب البوابة');
  });
}
