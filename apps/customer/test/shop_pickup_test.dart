// «استلام من المحل» on the customer's order details: when, where, the map, and no delivery line.
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';

http.Response response(dynamic value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  testWidgets(
    'a ready pickup order tells the customer to come, shows the shop address and owes the shop, with no delivery fee',
    (tester) async {
      final api = TayarakApi(
        base: Uri.parse('https://api.example.com/api/'),
        transport: MockClient((request) async {
          if (request.url.path.endsWith('login')) {
            return response({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (request.url.path.endsWith('/me')) {
            return response({
              'id': 'synthetic-customer',
              'displayName': 'عميل تجريبي',
              'role': 'CUSTOMER',
            });
          }
          return response({
            'id': 'order-pickup',
            'status': 'CONFIRMED',
            'isSandbox': false,
            'fulfilment': 'PICKUP',
            'productsTotalPiasters': 4500,
            'deliveryFeePiasters': null,
            'vendorOrders': [
              {
                'id': 'v1',
                'branchLabel': 'فرع المحطة',
                'status': 'READY',
                'itemTotalPiasters': 4500,
                'items': [],
              },
            ],
            'cancellations': [],
            'pickup': {
              'shopName': 'مخبز تجريبي',
              'branchLabel': 'فرع المحطة',
              'addressText': 'شارع المحطة، ديروط',
              'latitude': 27.5,
              'longitude': 30.8,
              'readyBy': '2026-12-15T14:15:00.000Z',
              'readyAt': '2026-12-15T14:10:00.000Z',
              'status': 'READY',
            },
          });
        }),
      );
      await api.login(
        '+10000000000000',
        'synthetic test password',
        requiredRole: 'CUSTOMER',
      );
      addTearDown(api.close);
      tester.view
        ..physicalSize = const Size(800, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: CustomerOrderDetail(api: api, orderId: 'order-pickup'),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text(
          'طلبك جاهز، تعالى استلمه من \u2068مخبز تجريبي • فرع المحطة\u2069',
        ),
        findsOneWidget,
      );
      expect(find.text('شارع المحطة، ديروط'), findsOneWidget);
      expect(
        find.text('هتدفع للمحل ${egp(4500)} كاش لما تستلم.'),
        findsOneWidget,
      );
      expect(find.text('افتح مكان المحل على الخريطة'), findsOneWidget);
      expect(find.text('التوصيل'), findsNothing, reason: 'no delivery fee');
      expect(find.text('استلمته'), findsOneWidget, reason: 'two milestones');
      expect(
        find.text('في الطريق'),
        findsNothing,
        reason: 'nothing on the road',
      );
      expect(tester.takeException(), null);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
