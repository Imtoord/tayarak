// Shop-funded discount codes on the real cash checkout (owner, 17 December 2026; docs/production/PROMOTIONS.md).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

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

final cart = Cart.fromJson({
  'id': 'c1',
  'regionId': 'r1',
  'version': 4,
  'productsTotalPiasters': 4500,
  'items': [
    {
      'productId': 'p1',
      'branchId': 'b1',
      'branchLabel': 'فرع المحطة',
      'name': 'منتج تجريبي',
      'qty': 1,
      'observedUnitPricePiasters': 4500,
      'available': true,
    },
  ],
});

Future<TayarakApi> service(List<Json> sent, List<Json> previews) =>
    signedIn((request) async {
      final path = request.url.path;
      if (path.endsWith('customer/addresses')) {
        return json({
          'items': [
            {
              'id': 'a1',
              'label': 'البيت',
              'details': 'شارع تجريبي',
              'version': 0,
              'latitude': 27.18,
              'longitude': 31.18,
            },
          ],
        });
      }
      if (path.endsWith('/quotes')) {
        return json({
          'id': 'q1',
          'isMock': false,
          'currency': 'EGP',
          'productsTotalPiasters': 4500,
          'deliveryFeePiasters': 1600,
          'expiresAt': DateTime.now()
              .add(const Duration(minutes: 5))
              .toUtc()
              .toIso8601String(),
        }, 201);
      }
      if (path.endsWith('promotion-preview')) {
        final body = jsonDecode(request.body) as Json;
        previews.add(body);
        if (body['code'] == 'PLATFORM10') {
          return json({
            'code': 'PLATFORM10',
            'eligible': false,
            'reason': 'NOT_FOR_REAL_ORDERS',
            'cartVersion': 4,
          });
        }
        return json({
          'code': 'SHOP5',
          'eligible': true,
          'reason': null,
          'cartVersion': 4,
          'kind': 'FIXED_GOODS',
          'goodsDiscountPiasters': 500,
          'deliveryDiscountPiasters': 0,
          'discountPiasters': 500,
          'realOrdersEnabled': true,
        });
      }
      if (path.endsWith('live/orders')) {
        sent.add(jsonDecode(request.body) as Json);
        return json({'id': 'o1'}, 201);
      }
      return json({'message': 'unexpected'}, 404);
    });

void main() {
  testWidgets('no code field unless the region takes codes on real orders', (
    tester,
  ) async {
    final api = await service([], []);
    await tester.pumpWidget(app(LiveCheckoutScreen(api: api, cart: cart)));
    await tester.pumpAndSettle();
    expect(find.text('معاك كود خصم؟'), findsNothing);
    expect(find.text('كود الخصم'), findsNothing);
  });

  testWidgets(
    'a shop code takes its discount off the cash to pay and goes with the order; a platform code is refused',
    (tester) async {
      final sent = <Json>[], previews = <Json>[];
      final api = await service(sent, previews);
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.6;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        app(LiveCheckoutScreen(api: api, cart: cart, promotionCodes: true)),
      );
      await tester.pumpAndSettle();
      expect(totalLine('هتدفع عند الاستلام', '61'), findsOneWidget);

      expect(find.byType(TextField), findsNothing, reason: 'one line first');
      await tester.ensureVisible(find.text('اكتب الكود'));
      await tester.tap(find.text('اكتب الكود'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).last, 'PLATFORM10');
      await tester.tap(find.widgetWithText(FilledButton, 'تطبيق'));
      await tester.pumpAndSettle();
      expect(previews.last['live'], true, reason: 'asked for a real order');
      expect(previews.last['quoteId'], 'q1');
      expect(
        find.text('الكود ده مش شغال على الطلبات بالدفع عند الاستلام.'),
        findsOneWidget,
      );
      expect(totalLine('هتدفع عند الاستلام', '61'), findsOneWidget);

      await tester.enterText(find.byType(TextField).last, 'SHOP5');
      await tester.tap(find.widgetWithText(FilledButton, 'تطبيق'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('live-promotion-discount')), findsOne);
      expect(totalLine('هتدفع عند الاستلام', '56'), findsOneWidget);

      await tester.ensureVisible(
        find.widgetWithText(FilledButton, 'أكّد الطلب'),
      );
      await tester.tap(find.widgetWithText(FilledButton, 'أكّد الطلب'));
      await tester.pumpAndSettle();
      expect(sent.single['promotionCode'], 'SHOP5');
      expect(sent.single['quoteId'], 'q1');
    },
  );

  test('a Rider shop part pays the cash after the shop discount', () {
    final shop = LiveShop.fromJson({
      'id': 'v1',
      'status': 'READY',
      'version': 1,
      'itemTotalPiasters': 2000,
      'shopDiscountPiasters': 333,
      'cashPiasters': 1667,
    });
    expect(shop.goodsPiasters, 1667);
    expect(shop.discountPiasters, 333);
    final mine = LiveShop.fromJson({
      'id': 'v1',
      'status': 'READY',
      'version': 1,
      'itemTotalPiasters': 2000,
      'shopDiscountPiasters': 333,
    });
    expect(mine.goodsPiasters, 1667, reason: "the customer's list: no cash");
    final older = LiveShop.fromJson({
      'id': 'v2',
      'status': 'READY',
      'version': 1,
      'itemTotalPiasters': 2000,
    });
    expect(older.goodsPiasters, 2000, reason: 'an older service: the goods');
    expect(older.discountPiasters, 0);
  });
}
