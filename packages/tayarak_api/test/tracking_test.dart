import 'dart:async';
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
import 'package:tayarak_api/live_signals.dart';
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

/// The open line of the running app, as the screens see it.
class Line implements LiveSignals {
  final _said = StreamController<LiveSignal>.broadcast();
  @override
  bool connected = true;
  @override
  Stream<LiveSignal> get signals => _said.stream;
  void change() => _said.add(const LiveSignal());
  void moved() => _said.add(const LiveSignal(position: true));

  static Line open() {
    final line = Line();
    LiveSignals.current = line;
    addTearDown(() => LiveSignals.current = null);
    return line;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// The Rider's pin on the map.
final riderPin = find.descendant(
  of: find.byType(FlutterMap),
  matching: find.byIcon(Icons.two_wheeler),
);

class Server {
  Server(this.reply);
  http.Response Function() reply;
  int calls = 0;

  /// The Rider's photo; none by default, as for a Rider without one.
  FutureOr<http.Response> Function() photo = () => http.Response('', 404);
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
        expectSync(request.headers['authorization'], 'Bearer ${'A' * 43}');
        server.photoCalls++;
        return server.photo();
      }
      // Also a request that a signal sent, outside the steps of the test, is checked.
      expectSync(request.url.path, '/api/orders/order-1/tracking');
      expectSync(request.method, 'GET');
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
    // The client itself sends a read once more after 300 ms, so each of these is two requests.
    Future<void> wait(int seconds) async {
      await tester.pump(Duration(seconds: seconds));
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump();
    }

    await wait(15);
    // The last answer stays on screen while the connection is down.
    expect(find.text('المندوب في الطريق'), findsOneWidget);
    expect(find.textContaining('مفيش اتصال'), findsOneWidget);
    expect(server.calls, 3);
    // A phone without a network asks again soon.
    await wait(5);
    expect(server.calls, 5);
    down = false;
    await wait(5);
    expect(server.calls, 6);
    expect(find.textContaining('مفيش اتصال'), findsNothing);
    await close(tester);
  });

  testWidgets('a service that refuses is not asked again in a hurry', (
    tester,
  ) async {
    final server = Server(() => json({'message': 'busy'}, 503));
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now)),
    );
    await tester.pump();
    await tester.pump();
    final calls = server.calls;
    await tester.pump(const Duration(seconds: 14));
    expect(server.calls, calls);
    await tester.pump(const Duration(seconds: 1));
    expect(server.calls, greaterThan(calls));
    await close(tester);
  });

  testWidgets('without an answer for two minutes the Rider leaves the map', (
    tester,
  ) async {
    var down = false, time = now;
    final server = Server(() {
      if (down) throw http.ClientException('offline');
      return json(answer());
    });
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(
        OrderTrackingScreen(
          api: api,
          orderId: 'order-1',
          clock: () => time,
          showMap: true,
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    down = true;
    time = now.add(const Duration(seconds: 110));
    await tester.pump(const Duration(seconds: 15));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();
    expect(riderPin, findsOneWidget);
    time = now.add(const Duration(minutes: 2));
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();
    expect(riderPin, findsNothing);
    expect(find.byIcon(Icons.home_rounded), findsOneWidget);
    expect(find.text('مكان المندوب مش متحدّث'), findsOneWidget);
    expect(find.text('وقت الوصول مش معروف دلوقتي.'), findsOneWidget);
    await close(tester);
  });

  testWidgets('a photo that does not come does not hold the next reading', (
    tester,
  ) async {
    final server = Server(() => json(answer()));
    server.photo = () => Completer<http.Response>().future;
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now)),
    );
    await tester.pump();
    await tester.pump();
    expect(server.photoCalls, 1);
    await tester.pump(const Duration(seconds: 5));
    await tester.pump(const Duration(seconds: 10));
    expect(server.calls, 2);
    await close(tester);
  });

  testWidgets('reads at once when the customer comes back to the app', (
    tester,
  ) async {
    final server = Server(() => json(answer()));
    final api = await signedIn(server);
    await tester.pumpWidget(
      app(OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now)),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(server.calls, 1);
    for (final step in [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(step);
    }
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 100));
    expect(server.calls, 2);
    await close(tester);
  });

  group('the open line', () {
    testWidgets('a Rider who moved is read at once, and at most every 3 s', (
      tester,
    ) async {
      final line = Line.open();
      final server = Server(() => json(answer()));
      final api = await signedIn(server);
      await tester.pumpWidget(
        app(
          OrderTrackingScreen(api: api, orderId: 'order-1', clock: () => now),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(server.calls, 1);
      await tester.pump(const Duration(seconds: 4));
      line.moved();
      await tester.pump();
      await tester.pump();
      expect(server.calls, 2);
      for (var i = 0; i < 10; i++) {
        line.moved();
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(server.calls, 2, reason: 'one second later');
      await tester.pump(const Duration(seconds: 2));
      await tester.pump();
      expect(server.calls, 3, reason: 'the steps of three seconds, once');
      // Nothing more is said: a place that became too old is told by nobody, so it still asks, but rarely.
      // The moves have not put that off: it is 30 seconds after the first read.
      await tester.pump(const Duration(seconds: 22));
      expect(server.calls, 3);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(server.calls, 4);
      // The line breaks: from the next read on it asks as often as the service wants.
      line.connected = false;
      await tester.pump(const Duration(seconds: 30));
      await tester.pump();
      expect(server.calls, 5);
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      expect(server.calls, 6);
      await close(tester);
      line.moved();
      await tester.pump(const Duration(minutes: 1));
      expect(server.calls, 6, reason: 'the page is closed');
    });

    testWidgets(
      'reads never overlap: a change during a read asks for one more after it',
      (tester) async {
        final line = Line.open();
        final asked = <bool>[], answers = <Completer<Duration?>>[];
        late FollowReads reads;
        await tester.pumpWidget(
          app(
            _Reader(
              (state) => reads = FollowReads(state, (placeOnly) {
                asked.add(placeOnly);
                answers.add(Completer());
                return answers.last.future;
              }),
            ),
          ),
        );
        line.moved();
        await tester.pump();
        expect(asked, [true]);
        line
          ..change()
          ..moved()
          ..change();
        await tester.pump(const Duration(seconds: 5));
        expect(asked, [true]);
        answers.last.complete(const Duration(seconds: 15));
        await tester.pump();
        expect(asked, [true, false], reason: 'a change reads everything');
        var done = false;
        unawaited(reads.now().then((_) => done = true));
        await tester.pump();
        expect(asked, hasLength(2));
        answers.last.complete(const Duration(seconds: 15));
        await tester.pump();
        expect(asked, [true, false, false]);
        expect(done, isFalse, reason: 'its own answer is still to come');
        // Nothing more to follow: signals are about something else now.
        answers.last.complete(null);
        await tester.pump();
        expect(done, isTrue);
        line.change();
        await tester.pump(const Duration(minutes: 5));
        expect(asked, hasLength(3));
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('a Rider on the move never puts off the read of everything', (
      tester,
    ) async {
      final line = Line.open();
      final asked = <bool>[];
      await tester.pumpWidget(
        app(
          _Reader(
            (state) => FollowReads(state, (placeOnly) async {
              asked.add(placeOnly);
              return placeOnly
                  ? FollowReads.whileLive
                  : const Duration(seconds: 15);
            }),
          ),
        ),
      );
      line.change();
      await tester.pump();
      expect(asked, [false]);
      for (var second = 0; second < 30; second += 5) {
        line.moved();
        await tester.pump(const Duration(seconds: 5));
      }
      await tester.pump();
      expect(asked.where((placeOnly) => !placeOnly), hasLength(3));
      expect(asked.where((placeOnly) => placeOnly).length, greaterThan(3));
      await tester.pumpWidget(const SizedBox());
    });
  });

  testWidgets(
    'a road is black ahead of the Rider and grey behind them, and stays in the free part of the map',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      const road = [
        LatLng(27.000, 31.000),
        LatLng(27.010, 31.000),
        LatLng(27.010, 31.010),
      ];
      const end = LatLng(27.0101, 31.0101);
      const covered = EdgeInsets.only(top: 60, bottom: 400);
      Future<void> show(
        LatLng? rider, {
        bool behind = false,
        bool stale = false,
        EdgeInsets covered = covered,
      }) async {
        await tester.pumpWidget(
          app(
            FollowMap(
              rider: rider,
              vehicle: 'MOTORCYCLE',
              stage: behind,
              ahead: rider == null ? [road.first, end] : const [end],
              road: road,
              behind: behind,
              stale: stale,
              dashed: true,
              controls: false,
              covered: covered,
              pins: const [],
            ),
          ),
        );
        for (var i = 0; i < 4; i++) {
          await tester.pump(const Duration(seconds: 1));
        }
      }

      List<Polyline> lines() => [
        for (final layer in tester.widgetList<PolylineLayer>(
          find.byType(PolylineLayer),
        ))
          ...layer.polylines,
      ];
      bool free(LatLng at, [EdgeInsets covered = covered]) {
        final camera = tester
            .widget<FlutterMap>(find.byType(FlutterMap))
            .mapController!
            .camera;
        return covered
            .deflateRect(Offset.zero & camera.nonRotatedSize)
            .contains(camera.latLngToScreenOffset(at));
      }

      await show(const LatLng(27.006, 31.000));
      final [trail, ahead] = lines();
      expect(trail.points, road);
      expect(trail.color, tayarakField);
      expect(ahead.color, tayarakInk);
      expect(ahead.points.first.latitude, closeTo(27.006, .0001));
      expect(ahead.points.last, end, reason: 'the door is off the street');
      expect(ahead.points, hasLength(4));
      expect(ahead.pattern, const StrokePattern.solid());
      expect(road.skip(1).every(free), isTrue);
      expect(free(road.first), isFalse, reason: 'they have been there');

      await show(const LatLng(27.006, 31.000), behind: true);
      expect(road.every(free), isTrue);

      // More of the map is free: the view uses it.
      const less = EdgeInsets.only(top: 60, bottom: 120);
      await show(const LatLng(27.006, 31.000), behind: true, covered: less);
      expect(road.every((at) => free(at, less)), isTrue);
      expect(road.every(free), isFalse);

      // Nobody on it: the whole trip, from its start to its end.
      await show(null, behind: true);
      expect(lines().single.points, [road.first, ...road, end]);
      expect(road.every(free), isTrue);

      Color pin() => tester
          .widgetList<DecoratedBox>(
            find.ancestor(of: riderPin, matching: find.byType(DecoratedBox)),
          )
          .map((box) => box.decoration)
          .whereType<BoxDecoration>()
          .first
          .color!;
      await show(const LatLng(27.006, 31.000));
      expect(pin(), tayarakRed);
      await show(const LatLng(27.006, 31.000), stale: true);
      expect(pin(), tayarakMuted);
      await close(tester);
    },
  );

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
    expect(riderPin, findsOneWidget, reason: 'what this Rider rides');
    expect(find.byIcon(Icons.home_rounded), findsOneWidget);
    expect(find.byIcon(Icons.storefront), findsWidgets);
    stale = true;
    await tester.pump(const Duration(seconds: 15));
    await tester.pump();
    expect(riderPin, findsNothing);
    expect(find.byIcon(Icons.home_rounded), findsOneWidget);
    await close(tester);
  });

  testWidgets(
    'keeps one map between readings and glides the Rider for as long as the readings are apart',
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
            find.ancestor(of: riderPin, matching: find.byType(MarkerLayer)),
          )
          .markers
          .single
          .point
          .longitude;
      expect(riderLng(), closeTo(31.2357, 1e-9));
      lng = 31.2397;
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      // Same map element (tiles and camera kept), and the marker is on its way, not jumped.
      expect(tester.element(find.byType(FlutterMap)), same(map));
      await tester.pump(const Duration(seconds: 5));
      expect(riderLng(), closeTo(31.2377, 1e-4), reason: 'half of ten seconds');
      // There before the next reading, so a Rider who stopped is not seen moving on.
      await tester.pump(const Duration(milliseconds: 5100));
      expect(riderLng(), closeTo(31.2397, 1e-9));
      await tester.pump(const Duration(seconds: 4));
      expect(riderLng(), closeTo(31.2397, 1e-9));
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

    testWidgets('comes closer with the Rider, a whole step at a time', (
      tester,
    ) async {
      var rider = const LatLng(30.1100, 31.2400);
      await open(
        tester,
        Server(
          () => json(
            answer({
              'pickups': <Object>[],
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
        await tester.pump(const Duration(seconds: 11));
      }

      final far = camera(tester).zoom;
      await rides(const LatLng(30.1000, 31.2400));
      expect(camera(tester).zoom, far, reason: 'not with every reading');
      await rides(const LatLng(30.0700, 31.2400));
      expect(camera(tester).zoom, greaterThanOrEqualTo(far + 1));
      await rides(const LatLng(30.0505, 31.2400));
      expect(camera(tester).zoom, greaterThan(15));
      // At the door the two pins are not one.
      expect(
        (tester.getCenter(riderPin) -
                tester.getCenter(find.byIcon(Icons.home_rounded)))
            .distance,
        greaterThan(30),
      );
      await close(tester);
    });

    testWidgets('a customer who moved it brings it back with one button', (
      tester,
    ) async {
      await open(tester, Server(() => json(answer())));
      final back = find.byTooltip('رجّع الخريطة للمندوب');
      expect(back, findsNothing);
      await tester.drag(find.byType(FlutterMap), const Offset(-700, 0));
      await tester.pump();
      await tester.pump(const Duration(seconds: 2));
      const rider = LatLng(30.0444, 31.2357);
      expect(camera(tester).visibleBounds.contains(rider), isFalse);
      expect(tester.getSize(back).shortestSide, greaterThanOrEqualTo(48));
      await tester.tap(back);
      await tester.pump();
      await tester.pump();
      expect(camera(tester).visibleBounds.contains(rider), isTrue);
      expect(back, findsNothing);
      await close(tester);
    });

    testWidgets(
      'fills the screen, goes on there, and the back button ends that first',
      (tester) async {
        final server = Server(() => json(answer()));
        final api = await signedIn(server);
        await tester.pumpWidget(app(const Text('تحت')));
        unawaited(
          tester
              .state<NavigatorState>(find.byType(Navigator))
              .push(
                MaterialPageRoute<void>(
                  builder: (_) => OrderTrackingScreen(
                    api: api,
                    orderId: 'order-1',
                    clock: () => now,
                    showMap: true,
                  ),
                ),
              ),
        );
        await tester.pump();
        await tester.pump();
        await tester.pump(const Duration(seconds: 1));
        final map = tester.element(find.byType(FlutterMap));
        final small = tester.getSize(find.byType(FlutterMap));
        final button = find.byTooltip('الخريطة على الشاشة كلها');
        expect(tester.getSize(button).shortestSide, greaterThanOrEqualTo(48));
        await tester.tap(button);
        await tester.pump();
        await tester.pump();
        expect(tester.getSize(find.byType(FlutterMap)), const Size(800, 600));
        expect(
          find.ancestor(
            of: find.byType(FlutterMap),
            matching: find.byType(OwnsFoot),
          ),
          findsOneWidget,
          reason: 'no bar of the app over the map',
        );
        expect(tester.element(find.byType(FlutterMap)), same(map));
        final calls = server.calls;
        await tester.pump(const Duration(seconds: 15));
        await tester.pump();
        expect(server.calls, greaterThan(calls), reason: 'it still follows');

        await tester.binding.handlePopRoute();
        await tester.pump();
        await tester.pump();
        expect(tester.getSize(find.byType(FlutterMap)), small);
        expect(tester.element(find.byType(FlutterMap)), same(map));
        expect(find.byType(OrderTrackingScreen), findsOneWidget);
        // And with the same button.
        await tester.tap(button);
        await tester.pump();
        await tester.tap(find.byTooltip('صغّر الخريطة'));
        await tester.pump();
        expect(tester.getSize(find.byType(FlutterMap)), small);
        await tester.binding.handlePopRoute();
        await tester.pump();
        await tester.pump(const Duration(seconds: 1));
        expect(find.byType(OrderTrackingScreen), findsNothing);
        expect(tester.takeException(), isNull);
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

class _Reader extends StatefulWidget {
  const _Reader(this.start);
  final FollowReads Function(State state) start;
  @override
  State<_Reader> createState() => _ReaderState();
}

class _ReaderState extends State<_Reader> {
  late final FollowReads reads = widget.start(this);
  @override
  void initState() {
    super.initState();
    reads;
  }

  @override
  void dispose() {
    reads.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => const SizedBox();
}
