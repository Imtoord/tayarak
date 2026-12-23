import 'dart:convert';

import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/map/moving_marker.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/order_tracking.dart';

/// The customer's live map («تابع الطلب»): where its pins stand, and what it does when an answer does not come.
class Service {
  LatLng rider = const LatLng(27.5631, 30.8092);

  /// The status of the next tracking answers; 0 is no network.
  int tracking = 200;
  int asked = 0;
  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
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
        return _json([
          {
            'id': 'o1',
            'status': 'OUT_FOR_DELIVERY',
            'createdAt': '2026-12-23T17:55:00.000Z',
            'deliveryFeePiasters': 2900,
            'toPayPiasters': 7900,
            'vendorOrders': <Object>[],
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
          'rider': {
            'lat': rider.latitude,
            'lng': rider.longitude,
            'obtainedAt': '2026-12-23T18:00:00.000Z',
          },
          'destination': {'lat': 27.571, 'lng': 30.8253},
          'pickups': <Object>[],
          'pollAfterSeconds': 10,
        });
      }
      return _json({'message': 'none'}, 404);
    }),
  );
}

http.Response _json(Object? value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

final _home = find.byIcon(Icons.home_rounded),
    _rider = find.descendant(
      of: find.byType(MovingMarker),
      matching: find.byIcon(Icons.delivery_dining),
    );

void main() {
  late DateTime now;

  /// The page on a phone of [size] with a status bar, as the customer opened it.
  Future<Service> open(
    WidgetTester t, {
    Size size = const Size(360, 780),
    double bar = 44,
  }) async {
    now = DateTime.utc(2026, 12, 23, 18);
    t.view
      ..physicalSize = size
      ..devicePixelRatio = 1
      ..padding = FakeViewPadding(top: bar);
    addTearDown(t.view.reset);
    final service = Service();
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
        home: CustomerOrderTracking(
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

  /// [time] goes by, for the page's timer and for its clock.
  Future<void> wait(WidgetTester t, Duration time) async {
    now = now.add(time);
    await t.pump(time);
    await t.pumpAndSettle();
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
      service.rider = const LatLng(27.5665, 30.8162);
      await wait(t, const Duration(seconds: 15));
      expect(service.asked, 2);
      final stopped = t.getCenter(_rider);
      expect((stopped - first).distance, greaterThan(20));
      // The same place again, twice, ten seconds apart each time.
      await wait(t, const Duration(seconds: 10));
      expect(t.getCenter(_rider), stopped);
      await wait(t, const Duration(seconds: 10));
      expect(service.asked, 4);
      expect(t.getCenter(_rider), stopped);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('an answer that does not come keeps the map, but not for long', (
    t,
  ) async {
    final service = await open(t);
    await wait(t, const Duration(seconds: 15));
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
    // An order that is no longer theirs to follow shows no map at once.
    service.tracking = 404;
    await wait(t, const Duration(seconds: 10));
    expect(find.byType(FlutterMap), findsNothing);
    await t.pumpWidget(const SizedBox());
  });
}
