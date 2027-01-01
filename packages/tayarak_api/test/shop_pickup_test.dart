// «استلام من المحل» (owner, 15 December 2026): the checkout choice and the pickup order view.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/checkout_parts.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/pickup_card.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'order_page.dart';
import 'total_line.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler,
) async {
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
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Json line(String product, String branch, String label) => {
  'productId': product,
  'branchId': branch,
  'branchLabel': label,
  'name': 'منتج $product',
  'qty': 1,
  'observedUnitPricePiasters': 2500,
  'available': true,
};

Cart cart(List<Json> lines) => Cart.fromJson({
  'id': 'c1',
  'regionId': 'r1',
  'version': 4,
  'productsTotalPiasters': 2500 * lines.length,
  'items': lines,
});

Json address() => {
  'id': 'a1',
  'label': 'البيت',
  'details': 'شارع تجريبي',
  'version': 0,
  'latitude': 27.0,
  'longitude': 31.0,
};

void main() {
  testWidgets(
    'a one-shop cart can be picked up at the shop: no delivery price, and «أكّد الطلب» places it',
    (tester) async {
      Json? sent;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('customer/addresses')) {
          return json({
            'items': [address()],
          });
        }
        if (request.url.path.endsWith('live/orders') &&
            request.method == 'POST') {
          sent = jsonDecode(request.body) as Json;
          return json({'id': 'o1'}, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      String? placed;
      await tester.pumpWidget(
        app(
          Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () async {
                  placed = await Navigator.push<String>(
                    context,
                    MaterialPageRoute(
                      builder: (_) => LiveCheckoutScreen(
                        api: api,
                        cart: cart([line('p1', 'b1', 'فرع المحطة')]),
                        pickupAvailable: true,
                      ),
                    ),
                  );
                },
                child: const Text('افتح'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('افتح'));
      await tester.pumpAndSettle();
      expect(find.text('توصيل للبيت'), findsOneWidget);
      expect(find.text('التوصيل'), findsWidgets);
      expect(
        find.widgetWithText(FilledButton, 'احسب سعر التوصيل'),
        findsOneWidget,
        reason: 'delivery stays the default',
      );
      // The delivery price is asked on opening now, so the choice may sit lower on a small screen.
      await tester.ensureVisible(find.text('هستلم بنفسي'));
      await tester.tap(find.text('هستلم بنفسي'));
      await tester.pumpAndSettle();
      expect(
        find.widgetWithText(FilledButton, 'احسب سعر التوصيل'),
        findsNothing,
      );
      expect(find.text('هنوصّل فين'), findsNothing, reason: 'no address');
      expect(answer(tester, 'هتستلم من'), 'فرع المحطة');
      await tester.scrollUntilVisible(
        find.text('من غير توصيل'),
        100,
        scrollable: find.byType(Scrollable).last,
      );
      expect(totalLine('هتدفع لما تستلم', '25'), findsOneWidget);
      final confirm = find.widgetWithText(FilledButton, 'أكّد الطلب');
      expect(confirm, findsOneWidget);
      expect(tester.getSize(confirm).height, greaterThanOrEqualTo(48));
      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(sent?['fulfilment'], 'PICKUP');
      expect(sent?['cartVersion'], 4);
      expect(sent!.containsKey('quoteId'), isFalse);
      expect(sent!.containsKey('scheduledFor'), isFalse);
      expect(placed, 'o1');
    },
  );

  testWidgets(
    'the delivery price shows on opening, without «احسب سعر التوصيل», and again for another vehicle',
    (tester) async {
      final asked = <String>[];
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('customer/addresses')) {
          return json({
            'items': [address()],
          });
        }
        if (request.url.path.endsWith('/quotes')) {
          final vehicle =
              (jsonDecode(request.body) as Json)['vehicleType'] as String;
          asked.add(vehicle);
          return json({
            'id': 'q${asked.length}',
            'isMock': false,
            'currency': 'EGP',
            'productsTotalPiasters': 4500,
            'deliveryFeePiasters': vehicle == 'MOTORCYCLE' ? 1600 : 2500,
            'expiresAt': DateTime.now()
                .add(const Duration(minutes: 5))
                .toUtc()
                .toIso8601String(),
          }, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.6;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        app(
          LiveCheckoutScreen(
            api: api,
            cart: cart([line('p1', 'b1', 'فرع المحطة')]),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(asked, ['MOTORCYCLE'], reason: 'asked once, on opening');
      expect(
        find.widgetWithText(FilledButton, 'احسب سعر التوصيل'),
        findsNothing,
      );
      expect(find.widgetWithText(FilledButton, 'أكّد الطلب'), findsOneWidget);
      expect(find.text(egpShort(1600)), findsOneWidget);
      await pick(
        tester,
        'هنوصّل بإيه',
        option(liveVehicles.values.elementAt(1)),
      );
      expect(asked.length, 2);
      expect(asked.last, liveVehicles.keys.elementAt(1));
      expect(find.text(egpShort(2500)), findsWidgets);
      expect(totalLine('هتدفع عند الاستلام', '70'), findsOneWidget);
    },
  );

  testWidgets('a cart from two shops stays delivery, and says why', (
    tester,
  ) async {
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('customer/addresses')) {
        return json({
          'items': [address()],
        });
      }
      return json({'message': 'unexpected'}, 404);
    });
    await tester.pumpWidget(
      app(
        LiveCheckoutScreen(
          api: api,
          cart: cart([line('p1', 'b1', 'أ'), line('p2', 'b2', 'ب')]),
          pickupAvailable: true,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.text('الاستلام بنفسك متاح لما الطلب كله من محل واحد.'),
      findsOneWidget,
    );
    expect(
      tester.widget<ReceiveSwitch>(find.byType(ReceiveSwitch)).canCollect,
      isFalse,
    );
    await tester.tap(find.text('هستلم بنفسي'));
    await tester.pumpAndSettle();
    expect(
      find.widgetWithText(FilledButton, 'احسب سعر التوصيل'),
      findsOneWidget,
    );
  });

  testWidgets('without the region switch there is no choice at all', (
    tester,
  ) async {
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('customer/addresses')) {
        return json({
          'items': [address()],
        });
      }
      return json({'message': 'unexpected'}, 404);
    });
    await tester.pumpWidget(
      app(LiveCheckoutScreen(api: api, cart: cart([line('p1', 'b1', 'أ')]))),
    );
    await tester.pumpAndSettle();
    expect(find.byType(ReceiveSwitch), findsNothing);
  });

  testWidgets(
    'a pickup order says when it will be ready, where, opens the map and owes the shop, not a Rider',
    (tester) async {
      final readyBy = DateTime(2026, 12, 15, 16, 15);
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([
            {
              'id': 'o1',
              'status': 'CONFIRMED',
              'createdAt': '2026-12-15T13:00:00.000Z',
              'destinationText': 'شارع المحطة',
              'deliveryFeePiasters': 0,
              'toPayPiasters': 5000,
              'canCancel': false,
              'chatAvailable': true,
              'vendorOrders': [
                {
                  'id': 'v1',
                  'status': 'PREPARING',
                  'version': 2,
                  'itemTotalPiasters': 5000,
                  'branch': {
                    'label': 'فرع المحطة',
                    'vendor': {'name': 'مخبز'},
                  },
                  'items': [],
                },
              ],
              'substitutions': [],
              'pickup': {
                'shopName': 'مخبز',
                'branchLabel': 'فرع المحطة',
                'addressText': 'شارع المحطة، ديروط',
                'latitude': 27.5,
                'longitude': 30.8,
                'readyBy': readyBy.toUtc().toIso8601String(),
                'readyAt': null,
                'status': 'PREPARING',
              },
            },
          ]);
        }
        return json({'message': 'unexpected'}, 404);
      });
      Uri? opened;
      await tester.pumpWidget(
        app(OrderPage(api: api, openMap: (uri) => opened = uri)),
      );
      await tester.pumpAndSettle();
      expect(
        find.text(
          'طلبك هيبقى جاهز الساعة 4:15، تعالى استلمه من \u2068مخبز • فرع المحطة\u2069',
        ),
        findsOneWidget,
      );
      expect(find.text('شارع المحطة، ديروط'), findsOneWidget);
      expect(totalLine('هتدفع للمحل', egp(5000)), findsOneWidget);
      expect(find.textContaining('منها توصيل'), findsNothing);
      expect(
        find.text('إلغاء الطلب'),
        findsNothing,
        reason: 'the shop accepted',
      );
      expect(
        find.text(
          'المحل قبل طلبك وبيجهّزه. لو عايز تلغي، كلّم المحل أو خدمة العملاء.',
        ),
        findsOneWidget,
      );
      expect(find.text('كلّم المحل'), findsOneWidget);
      expect(
        find.textContaining('كلّم المندوب'),
        findsNothing,
        reason: 'no Rider comes for an order collected at the shop',
      );
      await tester.tap(find.text('افتح مكان المحل على الخريطة'));
      expect(opened?.host, 'www.google.com');
      expect(opened?.queryParameters['query'], '27.5,30.8');
      await tester.pumpWidget(const SizedBox());
    },
  );

  test(
    'the headline follows the pickup from waiting to ready to collected',
    () {
      LivePickup at(String status, {String? readyBy}) => LivePickup.fromJson({
        'shopName': 'مخبز',
        'branchLabel': 'مخبز',
        'addressText': '',
        'status': status,
        'readyBy': readyBy,
      });
      expect(
        pickupHeadline(at('PENDING'), 'PENDING_CONFIRMATION'),
        'المحل لسه هيأكد طلبك ويقولك هيبقى جاهز إمتى.',
      );
      expect(
        pickupHeadline(at('READY'), 'CONFIRMED'),
        'طلبك جاهز، تعالى استلمه من \u2068مخبز\u2069',
      );
      expect(
        pickupHeadline(at('DELIVERED'), 'DELIVERED'),
        'استلمت طلبك من \u2068مخبز\u2069',
      );
      expect(pickupClock(DateTime(2026, 12, 15, 0, 5)), '12:05');
      expect(pickupClock(DateTime(2026, 12, 15, 21, 30)), '9:30');
      expect(LivePickup.maybe(null), isNull);
      expect(at('PENDING').mapUri, isNull, reason: 'no point, no map button');
      expect(
        LiveRegionStatus.fromJson({
          'liveCashOnDelivery': false,
          'shopPickup': true,
        }).pickup,
        isFalse,
        reason: 'pickup needs real orders open',
      );
      expect(
        LiveRegionStatus.fromJson({
          'liveCashOnDelivery': true,
          'shopPickup': true,
        }).pickup,
        isTrue,
      );
    },
  );
  testWidgets(
    'only the vehicles the region can price are offered; none says delivery is not available (QA 2026-12-17)',
    (tester) async {
      final asked = <String>[];
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('customer/addresses')) {
          return json({
            'items': [address()],
          });
        }
        if (request.url.path.endsWith('/quotes')) {
          asked.add(
            (jsonDecode(request.body) as Json)['vehicleType'] as String,
          );
          return json({
            'id': 'q${asked.length}',
            'isMock': false,
            'currency': 'EGP',
            'productsTotalPiasters': 2500,
            'deliveryFeePiasters': 1600,
            'expiresAt': DateTime.now()
                .add(const Duration(minutes: 5))
                .toUtc()
                .toIso8601String(),
          }, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(
        app(
          LiveCheckoutScreen(
            api: api,
            cart: cart([line('p1', 'b1', 'فرع المحطة')]),
            vehicles: const ['CAR', 'BICYCLE'],
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(asked, ['CAR'], reason: 'the first offered vehicle is priced');
      expect(answer(tester, 'هنوصّل بإيه'), liveVehicles['CAR']);
      await openRow(tester, 'هنوصّل بإيه');
      expect(option(liveVehicles['TUKTUK']!), findsNothing);
      expect(option(liveVehicles['MOTORCYCLE']!), findsNothing);
      expect(option(liveVehicles['BICYCLE']!), findsOneWidget);

      asked.clear();
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        app(
          LiveCheckoutScreen(
            api: api,
            cart: cart([line('p1', 'b1', 'فرع المحطة')]),
            vehicles: const [],
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('التوصيل لسه مش متاح في منطقتك. جرّب تاني بعد شوية.'),
        findsOneWidget,
      );
      expect(asked, isEmpty, reason: 'nothing to price');
    },
  );
  testWidgets(
    'a delivery price that ran out is asked again before the order is sent',
    (tester) async {
      var quotes = 0, orders = 0;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('customer/addresses')) {
          return json({
            'items': [address()],
          });
        }
        if (request.url.path.endsWith('/quotes')) {
          quotes++;
          return json({
            'id': 'q$quotes',
            'isMock': false,
            'currency': 'EGP',
            'productsTotalPiasters': 2500,
            'deliveryFeePiasters': 1600,
            // The first price is about to run out; the second is fresh.
            'expiresAt': DateTime.now()
                .add(Duration(seconds: quotes == 1 ? 5 : 300))
                .toUtc()
                .toIso8601String(),
          }, 201);
        }
        if (request.url.path.endsWith('live/orders')) {
          orders++;
          return json({'id': 'o1'}, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(
        app(
          LiveCheckoutScreen(
            api: api,
            cart: cart([line('p1', 'b1', 'فرع المحطة')]),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(quotes, 1);
      await tester.tap(find.widgetWithText(FilledButton, 'أكّد الطلب'));
      await tester.pumpAndSettle();
      expect(quotes, 2, reason: 'asked again');
      expect(orders, 0, reason: 'nothing sent with the old price');
      expect(
        find.text('حدّثنا سعر التوصيل. راجعه وأكّد تاني.'),
        findsOneWidget,
      );
      await tester.tap(find.widgetWithText(FilledButton, 'أكّد الطلب'));
      await tester.pumpAndSettle();
      expect(orders, 1);
    },
  );
}
