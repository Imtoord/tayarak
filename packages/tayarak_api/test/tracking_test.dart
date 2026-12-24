import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/tracking_screen.dart';
import 'package:tayarak_api/ui.dart';

import 'english_check.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

final now = DateTime.utc(2026, 12, 7, 10);

Json answer([Json change = const {}]) => {
  'orderId': 'order-1',
  'mode': 'SANDBOX',
  'state': 'ON_THE_WAY',
  'vehicleType': 'MOTORCYCLE',
  'rider': {
    'lat': 30.0444,
    'lng': 31.2357,
    'obtainedAt': now.subtract(const Duration(minutes: 2)).toIso8601String(),
  },
  'lastLocationAt': now.subtract(const Duration(minutes: 2)).toIso8601String(),
  'destination': {'lat': 30.05, 'lng': 31.24},
  'pickups': [
    {'lat': 30.04, 'lng': 31.23, 'title': 'مخبز النور'},
  ],
  'stopsBeforeYou': 2,
  'eta': {
    'arrivesAt': now.add(const Duration(minutes: 20)).toIso8601String(),
    'basis': 'ROUTE_PLAN',
    'plannedAt': now.toIso8601String(),
  },
  'etaState': 'PLANNED',
  'pollAfterSeconds': 15,
  'checkedAt': now.toIso8601String(),
  ...change,
};

class Server {
  Server(this.reply);
  http.Response Function() reply;
  int calls = 0;

  /// The Rider's photo; none by default, as for a Rider without one.
  http.Response Function() photo = () => http.Response('', 404);
  int photoCalls = 0;
}

Future<TayarakApi> signedIn(Server server) async {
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
        return json({'id': 'me', 'role': 'CUSTOMER', 'displayName': 'تجريبي'});
      }
      if (request.url.path == '/api/orders/order-1/rider-photo') {
        expect(request.headers['authorization'], 'Bearer ${'A' * 43}');
        server.photoCalls++;
        return server.photo();
      }
      expect(request.url.path, '/api/orders/order-1/tracking');
      expect(request.method, 'GET');
      server.calls++;
      return server.reply();
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Future<void> close(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await tester.pump(const Duration(minutes: 1));
}

void main() {
  test('reads the answer and drops what is malformed', () {
    final view = OrderTrackingView.fromJson(
      answer({
        'pickups': [
          {'lat': 91, 'lng': 31},
          {'lat': '30', 'lng': 31},
          {'lat': 30.04, 'lng': 31.23},
        ],
        'pollAfterSeconds': 1,
      }),
    );
    expect(view.pickups.length, 1);
    expect(view.pickups.single.title, isNull);
    expect(view.pollAfter, const Duration(seconds: 10), reason: 'never faster');
    expect(
      OrderTrackingView.fromJson(answer({'etaState': 'UNKNOWN', 'eta': null}))
          .arrivesAt,
      isNull,
    );
    expect(OrderTrackingView.fromJson({}).state, 'PAUSED');
    final live = OrderTrackingView.fromJson(
      answer({
        'etaState': 'LIVE',
        'eta': {
          'arrivesAt': now.add(const Duration(minutes: 9)).toIso8601String(),
          'basis': 'LIVE_ROUTE',
          'computedAt': now.toIso8601String(),
        },
      }),
    );
    expect(live.liveEta, isTrue);
    expect(live.arrivesAt, now.add(const Duration(minutes: 9)));
    expect(OrderTrackingView.fromJson(answer()).liveEta, isFalse);
  });

  testWidgets(
    'shows the Rider, the own shop, the stops first and the estimate, '
    'and asks again after the interval',
    (tester) async {
      final server = Server(() => json(answer()));
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now),
        ),
      );
      await tester.pump();
      await tester.pump();
      // The state is a heading with the age of the position under it.
      expect(find.text('المندوب في الطريق'), findsOneWidget);
      expect(find.text('آخر مكان من دقيقتين'), findsOneWidget);
      expect(
        find.text('لسه هيستلم من: ${isolate('مخبز النور')}'),
        findsOneWidget,
      );
      expect(find.text('قبلك 2 وقفة لطلبات تانية'), findsOneWidget);
      expect(
        find.textContaining('الوصول المتوقع حوالي 12:20 م'),
        findsOneWidget,
      );
      expect(find.textContaining('طلب تجريبي'), findsOneWidget);
      expect(server.calls, 1);
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      expect(server.calls, 2);
      await close(tester);
      expect(server.calls, 2, reason: 'no request after the screen closes');
    },
  );

  testWidgets(
    'never shows an old position as current, and says the time is unknown',
    (tester) async {
      final server = Server(
        () => json(
          answer({
            'state': 'LOCATION_STALE',
            'rider': null,
            'lastLocationAt': now
                .subtract(const Duration(minutes: 9))
                .toIso8601String(),
            'eta': null,
            'etaState': 'UNKNOWN',
          }),
        ),
      );
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(find.text('مكان المندوب مش متحدّث'), findsOneWidget);
      expect(
        find.text('آخر مرة من 9 دقايق. مش هنعرض مكان قديم كأنه الحالي.'),
        findsOneWidget,
      );
      expect(find.text('وقت الوصول مش معروف دلوقتي.'), findsOneWidget);
      expect(find.textContaining('في الطريق'), findsNothing);
      await close(tester);
    },
  );

  testWidgets(
    'shows the photo of the Rider carrying the order once, and drops it when the order ends',
    (tester) async {
      final face = File('test/fixtures/rider-face.jpg').readAsBytesSync();
      final server = Server(() => json(answer()))
        ..photo = () => http.Response.bytes(
          face,
          200,
          headers: {'content-type': 'image/jpeg'},
        );
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now),
        ),
      );
      await tester.pump();
      await tester.pump();
      await tester.pump();
      expect(find.bySemanticsLabel('صورة المندوب اللي جايلك'), findsOneWidget);
      expect(server.photoCalls, 1);
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      expect(server.photoCalls, 1, reason: 'asked once, not on every poll');
      server.reply = () => json(answer({'state': 'ENDED', 'rider': null}));
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      expect(find.bySemanticsLabel('صورة المندوب اللي جايلك'), findsNothing);
    },
  );

  testWidgets('shows no photo for a Rider without one', (tester) async {
    final server = Server(() => json(answer()));
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now)),
    );
    await tester.pump();
    await tester.pump();
    await tester.pump();
    expect(server.photoCalls, 1);
    expect(find.bySemanticsLabel('صورة المندوب اللي جايلك'), findsNothing);
  });

  testWidgets('stops asking once the order ends', (tester) async {
    final server = Server(
      () => json(
        answer({
          'state': 'ENDED',
          'rider': null,
          'lastLocationAt': null,
          'pickups': [],
          'stopsBeforeYou': null,
          'eta': null,
          'etaState': 'UNKNOWN',
        }),
      ),
    );
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(OrderTrackingScreen(api: api, orderId: 'order-1')),
    );
    await tester.pump();
    await tester.pump();
    expect(find.textContaining('التتبع خلص'), findsOneWidget);
    await tester.pump(const Duration(minutes: 2));
    expect(server.calls, 1);
    await close(tester);
  });

  testWidgets(
    'forgets the position when the order is no longer this customer\'s',
    (tester) async {
      var gone = false;
      final server = Server(
        () => gone ? json({'message': 'Not Found'}, 404) : json(answer()),
      );
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(find.textContaining('مخبز النور'), findsOneWidget);
      gone = true;
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      expect(find.textContaining('مخبز النور'), findsNothing);
      expect(find.textContaining('في الطريق'), findsNothing);
      await tester.pump(const Duration(minutes: 2));
      expect(server.calls, 2, reason: 'no retry after a refusal');
      await close(tester);
    },
  );

  testWidgets('keeps the last answer and retries after a network failure', (
    tester,
  ) async {
    var down = false;
    final server = Server(() {
      if (down) throw http.ClientException('offline');
      return json(answer());
    });
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now)),
    );
    await tester.pump();
    await tester.pump();
    down = true;
    await tester.pump(const Duration(seconds: 15));
    await tester.pump();
    // The last answer stays on screen while the connection is down.
    expect(find.text('المندوب في الطريق'), findsOneWidget);
    final calls = server.calls;
    await tester.pump(const Duration(seconds: 31));
    await tester.pump();
    expect(server.calls, greaterThan(calls));
    await close(tester);
  });

  testWidgets('marks the Rider on the map only while the position is fresh', (
    tester,
  ) async {
    var stale = false;
    final server = Server(
      () => json(
        stale ? answer({'state': 'LOCATION_STALE', 'rider': null}) : answer(),
      ),
    );
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(
        OrderTrackingScreen(
          api: api,
          orderId: 'order-1',
          clock: () => now,
          showMap: true,
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.byType(FlutterMap), findsOneWidget);
    expect(find.byIcon(Icons.delivery_dining), findsOneWidget);
    expect(find.byIcon(Icons.home_rounded), findsOneWidget);
    expect(find.byIcon(Icons.storefront), findsWidgets);
    stale = true;
    await tester.pump(const Duration(seconds: 15));
    await tester.pump();
    expect(find.byIcon(Icons.delivery_dining), findsNothing);
    expect(find.byIcon(Icons.home_rounded), findsOneWidget);
    await close(tester);
  });

  testWidgets(
    'keeps one map between readings and glides the Rider to the new position',
    (tester) async {
      var lng = 31.2357;
      final server = Server(
        () => json(
          answer({
            'rider': {
              'lat': 30.0444,
              'lng': lng,
              'obtainedAt': now.toIso8601String(),
            },
          }),
        ),
      );
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(
            api: api,
            orderId: 'order-1',
            clock: () => now,
            showMap: true,
          ),
        ),
      );
      await tester.pump();
      await tester.pump();
      final map = tester.element(find.byType(FlutterMap));
      double riderLng() => tester
          .widget<MarkerLayer>(
            find.ancestor(
              of: find.byIcon(Icons.delivery_dining),
              matching: find.byType(MarkerLayer),
            ),
          )
          .markers
          .single
          .point
          .longitude;
      expect(riderLng(), closeTo(31.2357, 1e-9));
      lng = 31.2457;
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      // Same map element (tiles and camera kept), and the marker is on its way, not jumped.
      expect(tester.element(find.byType(FlutterMap)), same(map));
      await tester.pump(const Duration(milliseconds: 700));
      expect(riderLng(), greaterThan(31.2357));
      expect(riderLng(), lessThan(31.2457));
      // There long before the next reading, so a Rider who stopped is not seen moving on.
      await tester.pump(const Duration(seconds: 1));
      expect(riderLng(), closeTo(31.2457, 1e-9));
      await tester.pump(const Duration(seconds: 12));
      expect(riderLng(), closeTo(31.2457, 1e-9));
      await close(tester);
    },
  );

  testWidgets(
    'says how old a place is by the service\'s clock, not the phone\'s',
    (tester) async {
      // This phone is an hour ahead of the service.
      var ahead = const Duration(hours: 1);
      final server = Server(() {
        final service = DateTime.now().toUtc().subtract(ahead);
        final read = service
            .subtract(const Duration(minutes: 2, seconds: 30))
            .toIso8601String();
        return http.Response(
          jsonEncode(
            answer({
              'rider': {'lat': 30.0444, 'lng': 31.2357, 'obtainedAt': read},
              'lastLocationAt': read,
            }),
          ),
          200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'date': HttpDate.format(service),
          },
        );
      });
      final api = await signedIn(server);
      // The service's clock is one for the whole app: the last answer puts it right again.
      addTearDown(() {
        ahead = Duration.zero;
        return api.orderTracking('order-1');
      });
      await tester.pumpWidget(
        app(OrderTrackingScreen(api: api, orderId: 'order-1')),
      );
      await tester.pump();
      await tester.pump();
      expect(find.text('آخر مكان من دقيقتين'), findsOneWidget);
      await close(tester);
    },
  );

  group('the live map', () {
    MapCamera camera(WidgetTester tester) => tester
        .widget<FlutterMap>(find.byType(FlutterMap))
        .mapController!
        .camera;

    Future<void> open(WidgetTester tester, Server server) async {
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(
            api: api,
            orderId: 'order-1',
            clock: () => now,
            showMap: true,
          ),
        ),
      );
      await tester.pump();
      await tester.pump();
    }

    testWidgets(
      'keeps the view of a customer who zoomed, until the Rider is in it again',
      (tester) async {
        var rider = const LatLng(30.0444, 31.2357);
        await open(
          tester,
          Server(
            () => json(
              answer({
                'rider': {
                  'lat': rider.latitude,
                  'lng': rider.longitude,
                  'obtainedAt': now.toIso8601String(),
                },
              }),
            ),
          ),
        );
        Future<void> rides(LatLng to) async {
          rider = to;
          await tester.pump(const Duration(seconds: 15));
          await tester.pump();
          await tester.pump(const Duration(seconds: 2));
        }

        // The customer looks at the street of the door, closer and closer.
        for (var tap = 0; tap < 3; tap++) {
          final door = tester.getCenter(find.byIcon(Icons.home_rounded));
          await tester.tapAt(door);
          await tester.pump(const Duration(milliseconds: 100));
          await tester.tapAt(door);
          await tester.pump();
          await tester.pump(const Duration(seconds: 1));
        }
        final zoom = camera(tester).zoom, middle = camera(tester).center;
        expect(camera(tester).visibleBounds.contains(rider), isFalse);
        for (final to in const [
          LatLng(30.0450, 31.2362),
          LatLng(30.0456, 31.2367),
        ]) {
          await rides(to);
          expect(camera(tester).zoom, zoom);
          expect(camera(tester).center, middle);
        }

        // The Rider comes into this view, and from then on the map follows them again.
        await rides(const LatLng(30.0499, 31.2399));
        expect(camera(tester).zoom, zoom);
        expect(camera(tester).visibleBounds.contains(rider), isTrue);
        await rides(const LatLng(30.0600, 31.2500));
        expect(camera(tester).zoom, lessThan(zoom));
        expect(camera(tester).visibleBounds.contains(rider), isTrue);
        await close(tester);
      },
    );

    testWidgets('never turns, whatever the fingers do', (tester) async {
      await open(tester, Server(() => json(answer())));
      final zoom = camera(tester).zoom;
      final middle = tester.getCenter(find.byType(FlutterMap));
      // Two fingers go apart and round their middle, 45 degrees in all.
      Offset arm(int step) =>
          Offset.fromDirection(step * math.pi / 36, 50.0 + step * 6);
      final one = await tester.startGesture(middle - arm(0), pointer: 1);
      final two = await tester.startGesture(middle + arm(0), pointer: 2);
      for (var step = 1; step <= 9; step++) {
        await one.moveTo(middle - arm(step));
        await two.moveTo(middle + arm(step));
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(camera(tester).zoom, greaterThan(zoom));
      expect(camera(tester).rotation, 0);
      await one.up();
      await two.up();
      await close(tester);
    });
  });

  testWidgets('reads fully in English', (tester) async {
    useEnglish();
    final server = Server(() => json(answer()));
    final api = await signedIn(server);
    await showEnglish(
      tester,
      OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now),
    );
    expect(find.text('Track the Rider'), findsOneWidget);
    expect(
      find.text('Still to collect from: ${isolate('مخبز النور')}'),
      findsOneWidget,
    );
    expectEnglish(
      tester,
      find.byType(OrderTrackingScreen),
      fromServer: {'مخبز النور'},
    );
    await close(tester);
  });

  testWidgets('a title the service writes itself reads in English', (
    tester,
  ) async {
    useEnglish();
    for (final (title, english) in [
      ('المحل', 'Shop'),
      ('مكان استلام الطرد', 'Parcel pickup point'),
    ]) {
      final server = Server(
        () => json(
          answer({
            'pickups': [
              {'lat': 30.04, 'lng': 31.23, 'title': title},
            ],
          }),
        ),
      );
      final api = await signedIn(server);
      await showEnglish(
        tester,
        OrderTrackingScreen(
          key: ValueKey(title),
          api: api,
          orderId: 'order-1',
          clock: () => now,
        ),
      );
      expect(
        find.text('Still to collect from: ${isolate(english)}'),
        findsOneWidget,
      );
      expectEnglish(tester, find.byType(OrderTrackingScreen));
      await close(tester);
    }
  });

  testWidgets(
    'follows the Rider of an order-anything request from its own address, without asking for a photo',
    (tester) async {
      final paths = <String>[];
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
            return json({
              'id': 'me',
              'role': 'CUSTOMER',
              'displayName': 'تجريبي',
            });
          }
          paths.add(request.url.path);
          return json(
            answer({
              'orderId': 'any-1',
              'kind': 'ANYTHING',
              'mode': 'LIVE',
              'pickups': [
                {'lat': 30.04, 'lng': 31.23, 'title': 'بقالة الحاج'},
              ],
              'stopsBeforeYou': null,
              'etaState': 'LIVE',
              'eta': {
                'arrivesAt': now
                    .add(const Duration(minutes: 9))
                    .toIso8601String(),
                'basis': 'LIVE_ROUTE',
                'computedAt': now.toIso8601String(),
              },
            }),
          );
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password',
        requiredRole: 'CUSTOMER',
      );
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(
            api: api,
            orderId: 'any-1',
            anything: true,
            clock: () => now,
            showMap: false,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(paths, ['/api/anything/orders/any-1/tracking']);
      expect(find.textContaining('المندوب في الطريق'), findsOneWidget);
      expect(find.textContaining('بقالة الحاج'), findsOneWidget);
      expect(find.textContaining('محسوب من مكان المندوب'), findsOneWidget);
      expect(find.textContaining('وقفة لطلبات تانية'), findsNothing);
      expect(find.textContaining('طلب تجريبي'), findsNothing);
      await close(tester);
    },
  );
}
