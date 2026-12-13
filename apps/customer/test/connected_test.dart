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
Future<TayarakApi> logged(
  Future<http.Response> Function(http.Request) handler,
) async {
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
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000000',
    'synthetic test password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget app(Widget child) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);
void main() {
  testWidgets(
    'cart uses branch labels, preserves integer money and rejects stale mutation without optimistic success',
    (tester) async {
      var mutations = 0;
      final api = await logged((request) async {
        if (request.method == 'PUT') {
          mutations++;
          expect(request.headers['Idempotency-Key'], isNotEmpty);
          expect(jsonDecode(request.body), {'qty': 2, 'expectedVersion': 4});
          return response({}, 409);
        }
        return response({
          'id': 'cart',
          'regionId': 'region',
          'version': 4,
          'productsTotalPiasters': 101,
          'items': [
            {
              'productId': 'p1',
              'branchId': 'b1',
              'branchLabel': 'فرع تجريبي',
              'name': 'منتج تجريبي',
              'qty': 1,
              'observedUnitPricePiasters': 101,
              'currentUnitPricePiasters': 101,
              'available': true,
              'priceChanged': false,
            },
          ],
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerCart(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('فرع تجريبي'), findsOneWidget);
      expect(find.textContaining('1.01'), findsWidgets);
      await tester.tap(find.byTooltip('زيادة منتج تجريبي'));
      await tester.pumpAndSettle();
      expect(mutations, 1);
      expect(find.textContaining('البيانات اتغيّرت'), findsOneWidget);
      expect(find.text('2'), findsNothing);
      expect(find.text('الطلب والدفع الحقيقي لسه مقفولين'), findsOneWidget);
      final disabled = tester.widget<FilledButton>(
        find.widgetWithText(FilledButton, 'الطلب والدفع الحقيقي لسه مقفولين'),
      );
      expect(disabled.onPressed, isNull);
    },
  );
  testWidgets(
    'an open order permits a whole-order cancellation request without promising a refund; a delivered one does not (QA 1.0.0 B9)',
    (tester) async {
      var requested = false;
      var status = 'DELIVERED';
      final api = await logged((request) async {
        if (request.method == 'POST') {
          expect(request.url.path, '/api/orders/order-1/cancellation-requests');
          expect(jsonDecode(request.body), {'reason': 'سبب تجريبي'});
          expect(request.headers['Idempotency-Key'], isNotEmpty);
          requested = true;
          return response({'status': 'REQUESTED'}, 201);
        }
        return response({
          'items': [
            {
              'id': 'order-1',
              'status': status,
              'createdAt': '2026-12-01T10:00:00.000Z',
              'isSandbox': true,
              'productsTotalPiasters': 101,
              'vendorOrderCount': 30,
              'latestCancellation': requested ? {'status': 'REQUESTED'} : null,
            },
          ],
          'pageInfo': {'nextCursor': null},
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('تم التسليم'), findsOneWidget);
      expect(find.text('1 ديسمبر 2026 • طلب رقم RDER-1'), findsOneWidget);
      expect(find.text('طلب إلغاء الطلب بالكامل'), findsNothing);
      status = 'CONFIRMED';
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('الطلب اتأكد'), findsOneWidget);
      await tester.tap(find.text('طلب إلغاء الطلب بالكامل'));
      await tester.pumpAndSettle();
      expect(find.textContaining('مش تأكيد استرداد فلوس'), findsOneWidget);
      await tester.enterText(find.byType(TextFormField), 'سبب تجريبي');
      await tester.tap(find.text('إرسال طلب الإلغاء'));
      await tester.pumpAndSettle();
      expect(requested, true);
      expect(find.textContaining('مش تأكيد استرداد'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'cancelling a real order from «طلباتي» says what really happened, also when it is refused',
    (tester) async {
      for (final (answer, code, text) in [
        ({'status': 'CANCELLED'}, 201, 'الطلب اتلغى، ومفيش حاجة تدفعها.'),
        (
          {'status': 'PICKING_UP', 'needsSupport': true},
          201,
          'المندوب استلم حاجات من المحل، فطلب الإلغاء راح لخدمة العملاء. الطلب مكمّل لحد ما يردّوا عليك.',
        ),
        (
          {
            'status': 'CANCELLATION_REQUESTED',
            'awaitingReturn': ['v1'],
          },
          201,
          'الإلغاء اتسجّل ومفيش حاجة تدفعها. الطلب هيتقفل لما المحل يرجّع للمندوب فلوسه.',
        ),
        (
          {'message': 'Order is already cancelled', 'statusCode': 409},
          409,
          'الطلب ده خلص أو اتلغى بالفعل.',
        ),
      ]) {
        var sent = false;
        final api = await logged((request) async {
          if (request.method == 'POST') {
            sent = true;
            return response(answer, code);
          }
          return response({
            'items': [
              {
                'id': 'order-1',
                'status': sent ? 'CANCELLED' : 'CONFIRMED',
                'createdAt': '2026-12-01T10:00:00.000Z',
                'isSandbox': false,
                'productsTotalPiasters': 101,
                'vendorOrderCount': 1,
                'canRequestCancellation': !sent,
                'latestCancellation': null,
              },
            ],
            'pageInfo': {'nextCursor': null},
          });
        });
        await tester.pumpWidget(app(CustomerOrders(api: api)));
        await tester.pumpAndSettle();
        await tester.tap(find.text('طلب إلغاء الطلب بالكامل'));
        await tester.pumpAndSettle();
        expect(find.textContaining('استرداد'), findsNothing);
        await tester.enterText(find.byType(TextFormField), 'سبب تجريبي');
        await tester.tap(find.text('إرسال طلب الإلغاء'));
        await tester.pumpAndSettle();
        expect(find.text(text), findsOneWidget, reason: text);
        expect(
          find.text('طلب إلغاء الطلب بالكامل'),
          findsNothing,
          reason: 'the list was read again',
        );
        await tester.pumpWidget(const SizedBox());
        api.close();
      }
    },
  );
  testWidgets(
    'order detail must not revive private cached rows after same-account reauthentication',
    (tester) async {
      final api = await logged((r) async {
        if (r.url.path.endsWith('logout')) return http.Response('', 204);
        if (r.url.path.endsWith('delivery-capabilities')) {
          return response({}, 404);
        }
        return response({
          'id': 'order-private',
          'status': 'OUT_FOR_DELIVERY',
          'isSandbox': true,
          'productsTotalPiasters': 101,
          'deliveryFeePiasters': 1500,
          'vendorOrders': [
            {
              'id': 'vendor-private',
              'branchLabel': 'سجل خاص للجلسة السابقة',
              'status': 'READY',
              'itemTotalPiasters': 101,
              'items': [],
            },
          ],
          'cancellations': [],
        });
      });
      addTearDown(api.close);
      // Tall enough for the whole detail, including the Rider tracking entry.
      tester.view
        ..physicalSize = const Size(800, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        app(CustomerOrderDetail(api: api, orderId: 'order-private')),
      );
      await tester.pumpAndSettle();
      expect(find.text('سجل خاص للجلسة السابقة'), findsOneWidget);
      expect(find.text('إجمالي الطلب'), findsOneWidget);
      expect(find.textContaining('16.01'), findsOneWidget);
      await api.logout();
      await api.login(
        '+10000000000000',
        'synthetic test password',
        requiredRole: 'CUSTOMER',
      );
      await tester.pumpWidget(
        app(CustomerOrderDetail(api: api, orderId: 'order-private')),
      );
      await tester.pumpAndSettle();
      expect(find.text('سجل خاص للجلسة السابقة'), findsNothing);
      expect(tester.takeException(), null);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'order authority failure must withhold previously rendered private rows',
    (tester) async {
      var revoked = false;
      final api = await logged((r) async {
        if (r.url.path.endsWith('delivery-capabilities')) {
          return response({}, 404);
        }
        if (revoked) return response({}, 403);
        return response({
          'id': 'order-private',
          'status': 'OUT_FOR_DELIVERY',
          'isSandbox': true,
          'productsTotalPiasters': 101,
          'vendorOrders': [
            {
              'id': 'vendor-private',
              'branchLabel': 'فرع خاص قبل سحب الصلاحية',
              'status': 'READY',
              'itemTotalPiasters': 101,
              'items': [],
            },
          ],
          'cancellations': [],
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        app(CustomerOrderDetail(api: api, orderId: 'order-private')),
      );
      await tester.pumpAndSettle();
      // The order's stages and arrival row now stand above the shops, as his sheet draws them, so the shop row
      // is reached by scrolling; what this test asserts is unchanged.
      await tester.scrollUntilVisible(
        find.text('فرع خاص قبل سحب الصلاحية'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('فرع خاص قبل سحب الصلاحية'), findsOneWidget);
      expect(find.text('إجمالي الطلب'), findsNothing);
      revoked = true;
      await tester.tap(find.byTooltip('تحديث التفاصيل'));
      await tester.pumpAndSettle();
      expect(find.text('فرع خاص قبل سحب الصلاحية'), findsNothing);
      expect(tester.takeException(), null);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'orders list shows a new status on its own, without a spinner or a manual refresh',
    (tester) async {
      var status = 'PENDING_CONFIRMATION', reads = 0;
      final api = await logged((request) async {
        reads++;
        return response({
          'items': [
            {
              'id': 'order-1',
              'status': status,
              'createdAt': '2026-12-01T10:00:00.000Z',
              'isSandbox': true,
              'productsTotalPiasters': 101,
              'vendorOrderCount': 1,
              'latestCancellation': null,
            },
          ],
          'pageInfo': {'nextCursor': null},
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('بانتظار تأكيد المحلات'), findsOneWidget);
      status = 'OUT_FOR_DELIVERY';
      final before = reads;
      await tester.pump(const Duration(seconds: 16));
      await tester.pump();
      expect(reads, before + 1);
      expect(find.text('في الطريق ليك'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'the order screen shows the tracking estimate with its qualifier, and no time after a refusal',
    (tester) async {
      final arrives = DateTime.utc(2026, 12, 13, 10, 15);
      var refused = false, trackingReads = 0;
      final api = await logged((request) async {
        if (request.url.path.endsWith('/tracking')) {
          trackingReads++;
          if (refused) return response({}, 403);
          return response({
            'state': 'ON_THE_WAY',
            'mode': 'LIVE',
            'rider': {
              'lat': 27.18,
              'lng': 31.18,
              'obtainedAt': DateTime.utc(2026, 12, 13, 10).toIso8601String(),
            },
            'destination': {'lat': 27.19, 'lng': 31.19},
            'etaState': 'LIVE',
            'eta': {
              'arrivesAt': arrives.toIso8601String(),
              'basis': 'LIVE_ROUTE',
            },
            'pollAfterSeconds': 30,
          });
        }
        if (request.url.path.endsWith('delivery-capabilities')) {
          return response({}, 404);
        }
        return response({
          'id': 'order-eta',
          'status': 'OUT_FOR_DELIVERY',
          'createdAt': DateTime.utc(2026, 12, 13, 9, 2).toIso8601String(),
          'productsTotalPiasters': 101,
          'vendorOrders': [],
          'cancellations': [],
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        app(CustomerOrderDetail(api: api, orderId: 'order-eta')),
      );
      await tester.pumpAndSettle();
      expect(trackingReads, greaterThan(0));
      expect(find.text('12:15 م'), findsOneWidget);
      expect(
        find.text('محسوب من مكان المندوب دلوقتي، مش وعد.'),
        findsOneWidget,
      );
      refused = true;
      await tester.tap(find.byTooltip('تحديث التفاصيل'));
      await tester.pumpAndSettle();
      expect(find.text('12:15 م'), findsNothing);
      expect(
        find.text(
          'مفيش موعد وصول معروف دلوقتي. الموعد الحقيقي بيظهر في تتبع المندوب لما الطلب يتحرك.',
        ),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox());
    },
  );
}
