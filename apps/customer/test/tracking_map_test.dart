import 'dart:async';
import 'dart:convert';
import 'dart:io' show HttpDate;

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/order_tracking.dart';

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

/// The customer's live map («تابع الطلب»): where its pins stand, and what it does when an answer does not come.
class Service {
  LatLng rider = const LatLng(27.5631, 30.8092);

  /// The status of the next tracking answers; 0 is no network.
  int tracking = 200;
  int asked = 0;

  /// The same for the order itself, and how often it was read.
  int orders = 200, read = 0;

  /// The order's own shops, whether their goods were picked up or not.
  List<Object> shops = const [];

  /// Laid over the tracking answers: another state, an arrival time.
  Map<String, Object?> change = const {};

  /// How far the service's clock is from this phone's; null sends no date.
  Duration? ahead;
  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      final answer = await _answer(r);
      if (ahead case final ahead?) {
        answer.headers['date'] = HttpDate.format(
          DateTime.now().toUtc().add(ahead),
        );
      }
      return answer;
    }),
  );

  Future<http.Response> _answer(http.Request r) async {
    final path = r.url.path;
    if (path.endsWith('login')) {
      return _json({
        'accessToken': 'A' * 43,
        'expiresAt': DateTime.now()
            .add(const Duration(hours: 1))
            .toIso8601String(),
      });
    }
    if (path.endsWith('me')) {
      return _json({'id': 'c1', 'displayName': 'عميل', 'role': 'CUSTOMER'});
    }
    if (path.endsWith('live/customer/orders')) {
      read++;
      if (orders == 0) throw http.ClientException('no network');
      if (orders != 200) return _json({'message': 'no'}, orders);
      return _json([
        {
          'id': 'o1',
          'status': 'OUT_FOR_DELIVERY',
          'createdAt': '2026-12-23T17:55:00.000Z',
          'deliveryFeePiasters': 2900,
          'toPayPiasters': 7900,
          'vendorOrders': shops,
        },
      ]);
    }
    if (path.endsWith('orders/o1/tracking')) {
      asked++;
      if (tracking == 0) throw http.ClientException('no network');
      if (tracking != 200) return _json({'message': 'no'}, tracking);
      return _json({
        'state': 'ON_THE_WAY',
        'mode': 'LIVE',
        'vehicleType': 'MOTORCYCLE',
        'rider': {
          'lat': rider.latitude,
          'lng': rider.longitude,
          'obtainedAt': '2026-12-23T18:00:00.000Z',
        },
        'destination': {'lat': 27.571, 'lng': 30.8253},
        'pickups': <Object>[],
        'pollAfterSeconds': 10,
        ...change,
      });
    }
    return _json({'message': 'none'}, 404);
  }
}

http.Response _json(Object? value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

final _home = find.byIcon(Icons.home_rounded),
    _rider = find.descendant(
      of: find.byType(MovingMarker),
      matching: find.byIcon(Icons.two_wheeler),
    );

/// A shop of the order that already gave its goods to the Rider.
const _shop = {
  'id': 'vo1',
  'status': 'PICKED_UP',
  'version': 1,
  'itemTotalPiasters': 5000,
  'branch': {
    'label': 'الفرع الرئيسي',
    'vendor': {'name': 'كشري تجريبي'},
    'latitude': '27.5601',
    'longitude': '30.8001',
  },
  'items': <Object>[],
};

void main() {
  late DateTime now;

  /// The page on a phone of [size] with a status bar, as the customer opened it; [appClock]: with the page's own
  /// clock, as the app opens it.
  Future<Service> open(
    WidgetTester t, {
    Size size = const Size(360, 780),
    double bar = 44,
    Service? from,
    bool appClock = false,
  }) async {
    now = DateTime.utc(2026, 12, 23, 18);
    t.view
      ..physicalSize = size
      ..devicePixelRatio = 1
      ..padding = FakeViewPadding(top: bar);
    addTearDown(t.view.reset);
    final service = from ?? Service();
    addTearDown(service.api.close);
    await service.api.login(
      '+10000000000',
      'test password 1',
      requiredRole: 'CUSTOMER',
    );
    await t.pumpWidget(
      MaterialApp(
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: appClock
            ? CustomerOrderTracking(
                api: service.api,
                orderId: 'o1',
                showMap: true,
              )
            : CustomerOrderTracking(
                api: service.api,
                orderId: 'o1',
                showMap: true,
                clock: () => now,
              ),
      ),
    );
    await t.pumpAndSettle();
    return service;
  }

  /// [time] goes by, for the page's timer and for its clock, and the answer of a read shows.
  Future<void> wait(WidgetTester t, Duration time) async {
    now = now.add(time);
    await t.pump(time);
    // Without a network the client itself sends a read once more after 300 ms.
    await t.pump(const Duration(milliseconds: 300));
    await t.pump();
  }

  for (final (size, bar) in [
    (const Size(360, 780), 44.0),
    (const Size(320, 568), 20.0),
  ]) {
    testWidgets(
      '$size: the pins stand clear of the back button and the sheet',
      (t) async {
        await open(t, size: size, bar: bar);
        final button = t.getRect(find.byType(RoundIconButton).first),
            sheet = t.getRect(find.text('في الطريق ليك').first);
        for (final pin in [_home, _rider]) {
          // The icon is 20 wide inside a pin of 44.
          final place = t.getRect(pin).inflate(12);
          expect(place.overlaps(button), isFalse, reason: '$place on $button');
          expect(place.top, greaterThan(bar));
          expect(place.bottom, lessThan(sheet.top));
          expect(place.left, greaterThanOrEqualTo(0));
          expect(place.right, lessThanOrEqualTo(size.width));
        }
        await t.pumpWidget(const SizedBox());
      },
    );
  }

  testWidgets(
    'it asks as often as the service says, and a Rider who stopped stays put',
    (t) async {
      final service = await open(t);
      final first = t.getCenter(_rider);
      expect(service.asked, 1);
      service.rider = const LatLng(27.5651, 30.8122);
      await wait(t, const Duration(seconds: 10));
      expect(service.asked, 2);
      // On the way for as long as the readings are apart, and there with the next one.
      await wait(t, const Duration(seconds: 5));
      final half = t.getCenter(_rider);
      expect((half - first).distance, greaterThan(10));
      await wait(t, const Duration(seconds: 5));
      expect(service.asked, 3);
      final stopped = t.getCenter(_rider);
      expect((stopped - half).distance, greaterThan(10));
      // The same place again, twice, ten seconds apart each time.
      await wait(t, const Duration(seconds: 10));
      expect(t.getCenter(_rider), stopped);
      await wait(t, const Duration(seconds: 10));
      expect(service.asked, 5);
      expect(t.getCenter(_rider), stopped);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a customer who zoomed in on the door keeps that view until they zoom out to the Rider',
    (t) async {
      final service = await open(t);
      MapCamera camera() =>
          t.widget<FlutterMap>(find.byType(FlutterMap)).mapController!.camera;
      bool riderShows() => camera().visibleBounds.contains(service.rider);

      // Nobody touched the map: a Rider who rides out of the view is followed.
      service.rider = const LatLng(27.5431, 30.7692);
      expect(riderShows(), isFalse);
      await wait(t, const Duration(seconds: 15));
      expect(riderShows(), isTrue);

      for (var i = 0; riderShows() && i < 5; i++) {
        final door = t.getCenter(_home);
        await t.tapAt(door);
        await t.pump(const Duration(milliseconds: 60));
        await t.tapAt(door);
        await t.pumpAndSettle();
      }
      expect(riderShows(), isFalse);
      final zoom = camera().zoom, center = camera().center;
      for (final place in const [
        LatLng(27.5451, 30.7722),
        LatLng(27.5471, 30.7752),
      ]) {
        service.rider = place;
        await wait(t, const Duration(seconds: 15));
        expect((camera().zoom, camera().center), (zoom, center));
      }

      // Two fingers together until the Rider shows, and the next time the Rider leaves the view it follows again.
      final middle = t.getCenter(find.byType(FlutterMap));
      final fingers = [
        await t.startGesture(middle - const Offset(120, 0), pointer: 11),
        await t.startGesture(middle + const Offset(120, 0), pointer: 12),
      ];
      for (var x = 110.0; x >= 10; x -= 10) {
        await fingers[0].moveTo(middle - Offset(x, 0));
        await fingers[1].moveTo(middle + Offset(x, 0));
        await t.pump(const Duration(milliseconds: 16));
      }
      for (final finger in fingers) {
        await finger.up();
      }
      await t.pumpAndSettle();
      expect(camera().zoom, lessThan(zoom));
      expect(riderShows(), isTrue);
      service.rider = const LatLng(27.0431, 30.2692);
      expect(riderShows(), isFalse);
      await wait(t, const Duration(seconds: 15));
      expect(riderShows(), isTrue);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('a phone with a wrong clock still shows the right minutes', (
    t,
  ) async {
    // The phone is one hour ahead of the service; the Rider is 25 minutes away.
    final service = Service()..ahead = const Duration(hours: -1);
    service.change = {
      'etaState': 'LIVE',
      'eta': {
        'arrivesAt': DateTime.now()
            .toUtc()
            .subtract(const Duration(minutes: 35))
            .toIso8601String(),
      },
    };
    await open(t, from: service, appClock: true);
    final shown = t.widget<Text>(find.textContaining('هيوصل خلال')).data!;
    // The app keeps the service's time between two answers: put it right again for the next test.
    service.ahead = Duration.zero;
    await service.api.liveCustomerOrders();
    expect(shown, matches('هيوصل خلال 2[45] دقيقة'));
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'an old place is named first, then the hour of the plan when there is one',
    (t) async {
      final service = Service()
        ..change = {
          'state': 'LOCATION_STALE',
          'rider': null,
          'etaState': 'PLANNED',
          // A quarter past eight in the evening in Cairo.
          'eta': {'arrivesAt': '2026-12-23T18:15:00.000Z'},
        };
      await open(t, from: service);
      final old = find.text('مكان المندوب مش متحدّث دلوقتي. الطلب لسه معاه.'),
          planned = find.text(
            'الوصول المتوقع حوالي 8:15 م (تقدير من خطة المشوار، مش وعد)',
          );
      expect(old, findsOneWidget);
      expect(planned, findsOneWidget);
      expect(t.getRect(old).bottom, lessThanOrEqualTo(t.getRect(planned).top));
      expect(find.textContaining('هيوصل خلال'), findsNothing);

      service.change = {'state': 'LOCATION_STALE', 'rider': null};
      await wait(t, const Duration(seconds: 15));
      expect(old, findsOneWidget);
      expect(planned, findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('an answer that does not come keeps the map, but not for long', (
    t,
  ) async {
    final service = await open(t);
    await wait(t, const Duration(seconds: 10));
    service.tracking = 0;
    await wait(t, const Duration(seconds: 10));
    expect(find.byType(FlutterMap), findsOneWidget);
    service.tracking = 503;
    await wait(t, const Duration(seconds: 100));
    expect(find.byType(FlutterMap), findsOneWidget);
    await wait(t, const Duration(seconds: 10));
    expect(find.byType(FlutterMap), findsNothing, reason: 'two minutes old');
    expect(find.text('في الطريق ليك'), findsWidgets);
    service.tracking = 200;
    await wait(t, const Duration(seconds: 15));
    expect(find.byType(FlutterMap), findsOneWidget);
    expect(find.textContaining('آخر تحديث'), findsNothing);
    // An order that is no longer theirs to follow shows no map at once.
    service.tracking = 404;
    await wait(t, const Duration(seconds: 10));
    expect(find.byType(FlutterMap), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'without a network the page says how old it is, and after two minutes it shows no Rider and no minutes',
    (t) async {
      final service = Service()
        ..change = {
          'etaState': 'LIVE',
          'eta': {'arrivesAt': '2026-12-23T18:12:00.000Z'},
        };
      await open(t, from: service);
      expect(find.textContaining('هيوصل خلال 12 دقيقة'), findsOneWidget);
      service
        ..orders = 0
        ..tracking = 0;
      await wait(t, const Duration(seconds: 10));
      expect(find.textContaining('آخر تحديث'), findsNothing);
      await wait(t, const Duration(seconds: 80));
      expect(
        find.text('مفيش اتصال بالإنترنت. آخر تحديث من دقيقة.'),
        findsOneWidget,
      );
      expect(
        find.textContaining('هيوصل خلال 10 دقايق'),
        findsOneWidget,
        reason: 'the minutes go on',
      );
      expect(_rider, findsOneWidget);
      await wait(t, const Duration(seconds: 30));
      expect(find.byType(FlutterMap), findsNothing);
      expect(find.textContaining('هيوصل خلال'), findsNothing);
      expect(find.text('في الطريق ليك'), findsWidgets);
      expect(
        find.text('مفيش اتصال بالإنترنت. آخر تحديث من دقيقتين.'),
        findsOneWidget,
      );
      // It asks again every five seconds, and everything comes back with the network.
      service
        ..orders = 200
        ..tracking = 200;
      await wait(t, const Duration(seconds: 5));
      expect(_rider, findsOneWidget);
      expect(find.textContaining('آخر تحديث'), findsNothing);
      // A service that is there but does not answer is not called a missing network.
      service.orders = 503;
      await wait(t, const Duration(seconds: 40));
      expect(
        find.textContaining('مش قادرين نحدّث الصفحة دلوقتي'),
        findsOneWidget,
      );
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the dashed line starts at the Rider on the map and passes no shop that is behind them',
    (t) async {
      final service = Service()..shops = [_shop];
      await open(t, from: service);
      const door = LatLng(27.571, 30.8253);
      List<LatLng> line() => t
          .widget<PolylineLayer>(find.byType(PolylineLayer))
          .polylines
          .single
          .points;
      LatLng pin() => t
          .widget<MarkerLayer>(
            find.ancestor(of: _rider, matching: find.byType(MarkerLayer)),
          )
          .markers
          .single
          .point;
      expect(line(), [service.rider, door]);
      final shop = find.descendant(
        of: find.byType(FlutterMap),
        matching: find.byIcon(Icons.storefront),
      );
      expect(shop, findsNothing);
      service.rider = const LatLng(27.5651, 30.8122);
      await wait(t, const Duration(seconds: 10));
      await wait(t, const Duration(seconds: 4));
      expect(pin().latitude, inExclusiveRange(27.5631, 27.5651));
      expect(line(), [pin(), door]);

      // Shops the Rider still has to visit are on the line, in their order.
      service.change = {
        'pickups': [
          {'lat': 27.566, 'lng': 30.815, 'title': 'فرن تجريبي'},
        ],
      };
      await wait(t, const Duration(seconds: 6));
      expect(line().skip(1), [const LatLng(27.566, 30.815), door]);

      // Before there is a Rider the order's own shops show where it comes from.
      service.change = {'state': 'WAITING_FOR_RIDER', 'rider': null};
      await wait(t, const Duration(seconds: 10));
      expect(line(), [const LatLng(27.5601, 30.8001), door]);
      expect(shop, findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('the map comes closer with the Rider', (t) async {
    final service = Service()..rider = const LatLng(27.5431, 30.7992);
    await open(t, from: service);
    double zoom() => t
        .widget<FlutterMap>(find.byType(FlutterMap))
        .mapController!
        .camera
        .zoom;
    final far = zoom();
    for (final at in const [
      LatLng(27.5600, 30.8150),
      LatLng(27.5680, 30.8230),
      LatLng(27.5705, 30.8250),
    ]) {
      service.rider = at;
      await wait(t, const Duration(seconds: 10));
    }
    await wait(t, const Duration(seconds: 10));
    expect(zoom(), greaterThan(far + 2));
    expect(
      (t.getCenter(_rider) - t.getCenter(_home)).distance,
      greaterThan(15),
    );
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'two fingers keep the place between them, and one button brings the Rider back',
    (t) async {
      final service = await open(t);
      MapCamera camera() =>
          t.widget<FlutterMap>(find.byType(FlutterMap)).mapController!.camera;
      final back = find.byTooltip('رجّع الخريطة للمندوب');
      expect(back, findsNothing);
      final from = t.getCenter(_home);
      final fingers = [
        await t.startGesture(from - const Offset(30, 0), pointer: 21),
        await t.startGesture(from + const Offset(30, 0), pointer: 22),
      ];
      for (var x = 35.0; x <= 200; x += 5) {
        await fingers[0].moveTo(from - Offset(x, 0));
        await fingers[1].moveTo(from + Offset(x, 0));
        await t.pump(const Duration(milliseconds: 16));
      }
      for (final finger in fingers) {
        await finger.up();
      }
      await t.pump();
      await t.pump(const Duration(seconds: 1));
      expect((t.getCenter(_home) - from).distance, lessThan(40));
      expect(camera().visibleBounds.contains(service.rider), isFalse);
      expect(t.getSize(back).shortestSide, greaterThanOrEqualTo(48));
      await t.tap(back);
      await t.pump();
      await t.pump();
      expect(camera().visibleBounds.contains(service.rider), isTrue);
      expect(back, findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the map fills the screen, one finger moves it there, and the phone\'s back button ends that first',
    (t) async {
      final service = await open(t, size: const Size(320, 568), bar: 20);
      final map = find.byType(FlutterMap), element = t.element(map);
      final small = t.getSize(map);
      await t.tap(find.byTooltip('الخريطة على الشاشة كلها'));
      await t.pump();
      await t.pump();
      expect(t.getSize(map), const Size(320, 568));
      expect(t.element(map), same(element), reason: 'the same streets');
      final asked = service.asked;
      await wait(t, const Duration(seconds: 10));
      expect(service.asked, greaterThan(asked), reason: 'it still follows');
      final before = t.getCenter(_home);
      await t.dragFrom(const Offset(160, 480), const Offset(0, -120));
      await t.pump();
      expect((t.getCenter(_home) - before).distance, greaterThan(60));

      await t.binding.handlePopRoute();
      await t.pump();
      await t.pump();
      expect(t.getSize(map), small);
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a Rider who moved is read without the order, and a change reads both',
    (t) async {
      final line = Line.open(), service = await open(t);
      expect((service.read, service.asked), (1, 1));
      await wait(t, const Duration(seconds: 5));
      service.rider = const LatLng(27.5651, 30.8122);
      line.moved();
      await wait(t, Duration.zero);
      expect((service.read, service.asked), (1, 2));
      line.change();
      await wait(t, Duration.zero);
      expect((service.read, service.asked), (2, 3));
      // The line is there, so it asks by itself only every 30 seconds.
      await wait(t, const Duration(seconds: 29));
      expect((service.read, service.asked), (2, 3));
      await wait(t, const Duration(seconds: 1));
      expect((service.read, service.asked), (3, 4));
      // A small window over the page does not stop it; another page does, and going back reads at once.
      final navigator = t.state<NavigatorState>(find.byType(Navigator));
      unawaited(
        navigator.push(
          DialogRoute<void>(
            context: navigator.context,
            builder: (_) => const Text('سؤال'),
          ),
        ),
      );
      await wait(t, const Duration(seconds: 1));
      line.change();
      await wait(t, Duration.zero);
      expect((service.read, service.asked), (4, 5));
      navigator.pop();
      await wait(t, const Duration(seconds: 1));
      unawaited(
        navigator.push(
          MaterialPageRoute<void>(builder: (_) => const Text('صفحة')),
        ),
      );
      await wait(t, const Duration(seconds: 1));
      line.change();
      await wait(t, const Duration(minutes: 1));
      expect((service.read, service.asked), (4, 5));
      navigator.pop();
      await t.pump();
      // The way back is a second long, and the page reads at its end.
      await wait(t, const Duration(seconds: 1));
      await wait(t, const Duration(seconds: 1));
      expect((service.read, service.asked), (5, 6));
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('the pin shows what the Rider rides', (t) async {
    final service = Service()..change = {'vehicleType': 'TUKTUK'};
    await open(t, from: service);
    expect(
      find.descendant(
        of: find.byType(MovingMarker),
        matching: find.byIcon(Icons.electric_rickshaw_outlined),
      ),
      findsOneWidget,
    );
    expect(_rider, findsNothing);
    await t.pumpWidget(const SizedBox());
  });
}
