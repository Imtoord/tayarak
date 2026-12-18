import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

// The customer removes an item from a placed real order (owner, 17 December 2026).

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

/// One order of rice (2) and vegetables (1) from one shop; [removed] units of rice already gone.
Json order({
  required bool removable,
  int removed = 0,
  String shopStatus = 'PREPARING',
}) => {
  'id': 'o1',
  'status': 'CONFIRMED',
  'createdAt': '2026-12-17T10:00:00.000Z',
  'destinationText': 'عنوان تجريبي',
  'deliveryFeePiasters': 2000,
  'toPayPiasters': 2000 + (2 - removed) * 3000 + 1500,
  'substitutionPreference': 'CONTACT_ME',
  'vendorOrders': [
    {
      'id': 'v1',
      'status': shopStatus,
      'version': 4 + removed,
      'itemTotalPiasters': (2 - removed) * 3000 + 1500,
      'canRemoveItems': removable,
      'branch': {
        'label': 'فرع تجريبي',
        'vendor': {'name': 'سوبر ماركت'},
      },
      'items': [
        {
          'id': 'rice',
          'productNameSnapshot': 'رز',
          'qty': 2,
          'removedQty': removed,
          'unitPricePiasters': 3000,
        },
        {
          'id': 'veg',
          'productNameSnapshot': 'خضار',
          'qty': 1,
          'removedQty': 0,
          'unitPricePiasters': 1500,
        },
      ],
    },
  ],
  'substitutions': [],
};

void main() {
  testWidgets(
    'each line has a remove action; the customer confirms and the totals come back from the service',
    (tester) async {
      final calls = <String>[];
      var removed = 0;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([order(removable: true, removed: removed)]);
        }
        if (request.url.path.endsWith('live/orders/o1/items/rice/removal')) {
          calls.add(
            '${request.headers['Idempotency-Key']!.isNotEmpty}:${request.body}',
          );
          removed = 2;
          return json({'orderId': 'o1', 'removedQty': 2}, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('هتدفع عند الاستلام ${egp(9500)}'),
        findsOneWidget,
      );
      expect(find.byTooltip('شيل رز من الطلب'), findsOneWidget);
      expect(find.byTooltip('شيل خضار من الطلب'), findsOneWidget);

      // Keeping it sends nothing.
      await tester.tap(find.byTooltip('شيل رز من الطلب'));
      await tester.pumpAndSettle();
      expect(find.text('تشيل رز من الطلب؟'), findsOneWidget);
      expect(find.text('شيل واحدة بس'), findsOneWidget);
      await tester.tap(find.text('سيبه'));
      await tester.pumpAndSettle();
      expect(calls, isEmpty);

      await tester.tap(find.byTooltip('شيل رز من الطلب'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('شيل الكل (2)'));
      await tester.pumpAndSettle();
      expect(calls, hasLength(1));
      expect(calls.single, contains('true:'));
      expect(calls.single, contains('"expectedVersion":4'));
      expect(calls.single, contains('"qty":2'));
      // The new lines and total, as the service has them: the rice struck out, no action on it any more.
      expect(
        find.textContaining('هتدفع عند الاستلام ${egp(3500)}'),
        findsOneWidget,
      );
      expect(find.textContaining('اتشال'), findsOneWidget);
      expect(find.byTooltip('شيل رز من الطلب'), findsNothing);
      expect(find.byTooltip('شيل خضار من الطلب'), findsOneWidget);
    },
  );

  testWidgets(
    'no remove action once the shop has it ready, and a refusal is shown in Arabic',
    (tester) async {
      var ready = false;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([
            order(removable: !ready, shopStatus: ready ? 'READY' : 'PREPARING'),
          ]);
        }
        if (request.url.path.endsWith('removal')) {
          ready = true;
          return json({
            'message': 'This shop order is ready or finished; its products cannot change now',
          }, 409);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('شيل خضار من الطلب'));
      await tester.pumpAndSettle();
      expect(find.text('شيل واحدة بس'), findsNothing, reason: 'one unit left');
      await tester.tap(find.text('شيله'));
      await tester.pumpAndSettle();
      expect(
        find.text('المحل جهّز الطلب خلاص، فمينفعش تشيل منه حاجة دلوقتي.'),
        findsOneWidget,
      );
      expect(find.byTooltip('شيل خضار من الطلب'), findsNothing);
      expect(find.byTooltip('شيل رز من الطلب'), findsNothing);
    },
  );
}
