import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/order_tracking.dart';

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
              'createdAt': '2025-12-01T10:00:00.000Z',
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
      expect(find.text('1 ديسمبر 2025 • رقم RDER-1'), findsOneWidget);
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
    'a real order is cancelled at the end of its own page, which says what really happened, also when it is refused',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      for (final (answer, code, status, part, text) in [
        (
          {'status': 'CANCELLED'},
          201,
          'CANCELLED',
          'CANCELLED',
          'مفيش حاجة تدفعها.',
        ),
        (
          {'status': 'PICKING_UP', 'needsSupport': true},
          201,
          'PICKING_UP',
          'PICKED_UP',
          'طلب الإلغاء اتبعت للدعم. الطلب مكمّل لحد ما الدعم يرد عليك، ومفيش فلوس اتحركت.',
        ),
        (
          {
            'status': 'CANCELLATION_REQUESTED',
            'awaitingReturn': ['v1'],
          },
          201,
          'CANCELLATION_REQUESTED',
          'RETURN_REQUESTED',
          'مفيش حاجة تدفعها. الطلب هيتقفل لما المحل يرجّع للمندوب فلوسه.',
        ),
        (
          {'message': 'Order is already cancelled', 'statusCode': 409},
          409,
          'CANCELLED',
          'CANCELLED',
          'الطلب ده خلص أو اتلغى بالفعل.',
        ),
      ]) {
        var sent = false;
        final api = await logged((request) async {
          final path = request.url.path;
          if (request.method == 'POST') {
            sent = path.endsWith('live/orders/order-1/cancel');
            return response(answer, code);
          }
          if (path.endsWith('live/customer/orders')) {
            return response([
              {
                'id': 'order-1',
                'status': sent ? status : 'CONFIRMED',
                'createdAt': '2026-12-01T10:00:00.000Z',
                'deliveryFeePiasters': 1500,
                'toPayPiasters': 1601,
                'canCancel': !sent,
                'vendorOrders': [
                  {
                    'id': 'v1',
                    'status': sent ? part : 'ACCEPTED',
                    'version': 1,
                    'itemTotalPiasters': 101,
                    'branch': {
                      'label': 'كشري',
                      'vendor': {'name': 'كشري'},
                    },
                  },
                ],
              },
            ]);
          }
          return response({
            'items': <Object>[],
            'pageInfo': {'nextCursor': null},
          });
        });
        await tester.pumpWidget(app(CustomerOrders(api: api)));
        await tester.pumpAndSettle();
        expect(find.text('إلغاء الطلب'), findsNothing, reason: 'on the list');
        await tester.tap(find.text('تابع الطلب'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('إلغاء الطلب'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField), 'سبب تجريبي');
        await tester.tap(find.byType(FilledButton).last);
        await tester.pumpAndSettle();
        expect(sent, isTrue);
        expect(find.text(text), findsOneWidget, reason: text);
        expect(find.text('إلغاء الطلب'), findsNothing, reason: status);
        expect(find.textContaining('استرداد'), findsNothing);
        await tester.pumpWidget(const SizedBox());
        api.close();
      }
    },
  );
  testWidgets(
    'a shop that refused its part is not in what the order comes to',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      Json shop(String id, String name, String status, int goods) => {
        'id': id,
        'status': status,
        'version': 1,
        'itemTotalPiasters': goods,
        'items': [
          {
            'id': 'line-$id',
            'productNameSnapshot': 'منتج $name',
            'qty': 1,
            'unitPricePiasters': goods,
          },
        ],
        'branch': {
          'label': name,
          'vendor': {'name': name},
        },
      };
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('live/customer/orders')) {
          return response([
            {
              'id': 'order-1',
              'status': 'DELIVERED',
              'createdAt': '2026-12-22T10:00:00.000Z',
              'deliveryFeePiasters': 2900,
              'toPayPiasters': 7900,
              'vendorOrders': [
                shop('vo1', 'سوبر ماركت الهدى', 'CANCELLED', 56200),
                shop('vo2', 'مخبز النور', 'PICKED_UP', 5000),
              ],
            },
          ]);
        }
        if (path.endsWith('/orders')) {
          return response({
            'items': [
              {
                'id': 'order-1',
                'status': 'DELIVERED',
                'isSandbox': false,
                'createdAt': '2026-12-22T10:00:00.000Z',
                'productsTotalPiasters': 61200,
                'goodsPiasters': 5000,
                'totalPiasters': 7900,
                'canRequestCancellation': false,
                'vendorOrderCount': 2,
                'items': [
                  {'name': 'منتج مخبز النور', 'options': <Object>[], 'qty': 1},
                ],
                'moreItems': 0,
                'shops': [
                  {'name': 'سوبر ماركت الهدى', 'billed': false},
                  {'name': 'مخبز النور', 'billed': true},
                ],
              },
            ],
            'pageInfo': {'nextCursor': null},
          });
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('${egp(7900)} بالتوصيل'), findsOneWidget);
      expect(find.textContaining('سوبر ماركت الهدى'), findsNothing);
      await tester.tap(find.text(isolate('مخبز النور')));
      await tester.pumpAndSettle();
      // Both parts are there: the one that came first, then the refused one with its amount struck out.
      expect(
        tester.getTopLeft(find.text('منتج مخبز النور')).dy,
        lessThan(tester.getTopLeft(find.text('منتج سوبر ماركت الهدى')).dy),
      );
      TextDecoration? line(int goods) => tester
          .widgetList<Text>(find.text(egp(goods)))
          .first
          .style
          ?.decoration;
      expect(line(56200), TextDecoration.lineThrough);
      expect(line(5000), isNull);
      expect(find.text(egp(56200)), findsOneWidget, reason: 'not in the bill');
      expect(find.text(egp(7900)), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'every real order on its way has its own card, the newest first, and none stands under the earlier ones',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      const rows = [
        ('order-3', 'DELIVERED', 'محل قديم', '2026-12-20T10:00:00.000Z'),
        ('order-1', 'OUT_FOR_DELIVERY', 'كشري', '2026-12-22T10:00:00.000Z'),
        ('order-2', 'CONFIRMED', 'بقالة', '2026-12-22T10:10:00.000Z'),
      ];
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('live/customer/orders')) {
          return response([
            for (final (id, status, shop, at) in rows)
              {
                'id': id,
                'status': status,
                'createdAt': at,
                'deliveryFeePiasters': 1500,
                'toPayPiasters': 10500,
                'vendorOrders': [
                  {
                    'id': 'part-$id',
                    'status': 'ACCEPTED',
                    'version': 1,
                    'itemTotalPiasters': 9000,
                    'branch': {
                      'label': shop,
                      'vendor': {'name': shop},
                    },
                  },
                ],
              },
          ]);
        }
        if (path.endsWith('/orders')) {
          return response({
            'items': [
              for (final (id, status, shop, at) in rows)
                {
                  'id': id,
                  'status': status,
                  'createdAt': at,
                  'productsTotalPiasters': 9000,
                  'vendorOrderCount': 1,
                  'shops': [
                    {'name': shop, 'billed': true},
                  ],
                  'isSandbox': false,
                  'canRequestCancellation': false,
                },
            ],
            'pageInfo': {'nextCursor': null},
          });
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      final follow = find.text('تابع الطلب');
      expect(follow, findsNWidgets(2));
      double top(String shop) =>
          tester.getTopLeft(find.textContaining(shop)).dy;
      final earlier = tester.getTopLeft(find.text('طلبات قبل كده')).dy;
      expect(top('بقالة'), lessThan(top('كشري')), reason: 'the newest first');
      expect(top('كشري'), lessThan(earlier));
      expect(top('محل قديم'), greaterThan(earlier));

      await tester.tap(follow.last);
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<CustomerOrderTracking>(find.byType(CustomerOrderTracking))
            .orderId,
        'order-1',
      );
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'after a real delivery, the card in «طلباتي» leads to the receipt, a problem and a return',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      var sandbox = false, returnsOpen = true, status = 'DELIVERED';
      String? confirmedAt;
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('live/customer/orders')) {
          return response([
            if (!sandbox)
              {
                'id': 'order-1',
                'status': status,
                'version': 3,
                'createdAt': '2026-12-22T10:00:00.000Z',
                'deliveryFeePiasters': 1500,
                'toPayPiasters': 10500,
                'returnsOpen': returnsOpen,
                'canCancel': false,
                'receivedConfirmedAt': confirmedAt,
                'vendorOrders': [
                  {
                    'id': 'vo1',
                    'status': 'PICKED_UP',
                    'version': 1,
                    'itemTotalPiasters': 9000,
                    'branch': {
                      'label': 'فرع',
                      'vendor': {'name': 'كشري'},
                    },
                  },
                ],
              },
          ]);
        }
        if (path.endsWith('orders/order-1/receipt')) {
          confirmedAt = '2026-12-22T11:00:00.000Z';
          return response({'answer': 'CONFIRMED'}, 201);
        }
        if (path.endsWith('orders/order-1')) {
          return response({
            'id': 'order-1',
            'status': status,
            'version': 3,
            'isSandbox': sandbox,
            'productsTotalPiasters': 9000,
            'deliveryFeePiasters': 1500,
            'cancellations': <Object>[],
            'vendorOrders': [
              {
                'id': 'vo1',
                'branchLabel': 'فرع',
                'status': 'PICKED_UP',
                'itemTotalPiasters': 9000,
                'items': <Object>[],
              },
            ],
          });
        }
        if (path.endsWith('/orders')) {
          return response({
            'items': [
              {
                'id': 'order-1',
                'status': status,
                'createdAt': '2026-12-22T10:00:00.000Z',
                'productsTotalPiasters': 9000,
                'vendorOrderCount': 1,
                'isSandbox': sandbox,
                'canRequestCancellation': false,
              },
            ],
            'pageInfo': {'nextCursor': null},
          });
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      // The card opens the order's own page, with all three until it is answered.
      await tester.tap(find.textContaining('كشري'));
      await tester.pumpAndSettle();
      for (final action in ['استلمت طلبي كله', 'في مشكلة', 'رجّع منتجات']) {
        expect(find.text(action), findsOneWidget, reason: action);
      }
      await tester.tap(find.text('استلمت طلبي كله'));
      await tester.pumpAndSettle();
      expect(find.text('أكّدت إنك استلمت طلبك كله.'), findsOneWidget);
      expect(find.text('في مشكلة'), findsNothing);
      expect(find.text('رجّع منتجات'), findsOneWidget);
      expect(find.text('قيّم الطلب'), findsOneWidget);
      expect(find.text('اطلب تاني'), findsOneWidget);

      Future<void> open() async {
        await tester.pumpWidget(const SizedBox());
        await tester.pumpWidget(app(CustomerOrders(api: api)));
        await tester.pumpAndSettle();
        await tester.tap(find.textContaining('كشري'));
        await tester.pumpAndSettle();
      }

      // A reported problem is with support: the products can still go back, and nothing is asked again.
      (status, confirmedAt) = ('DISPUTED', null);
      await open();
      expect(find.text('رجّع منتجات'), findsOneWidget);
      expect(find.text('استلمت طلبي كله'), findsNothing);
      expect(find.text('قيّم الطلب'), findsNothing);

      // Confirmed, and no returns here: nothing is offered. A sandbox order keeps its own report.
      (status, confirmedAt) = ('DELIVERED', '2026-12-22T11:00:00.000Z');
      returnsOpen = false;
      await open();
      expect(find.text('رجّع منتجات'), findsNothing);
      expect(find.text('استلمت طلبي كله'), findsNothing);
      sandbox = true;
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        app(CustomerOrderDetail(api: api, orderId: 'order-1')),
      );
      await tester.pumpAndSettle();
      expect(find.text('بلّغ عن مشكلة'), findsOneWidget);
      expect(find.text('رجّع منتجات'), findsNothing);
      await tester.pumpWidget(const SizedBox());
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
      // Tall enough for the whole detail.
      tester.view
        ..physicalSize = const Size(800, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        app(CustomerOrderDetail(api: api, orderId: 'order-private')),
      );
      await tester.pumpAndSettle();
      expect(find.text('سجل خاص للجلسة السابقة'), findsOneWidget);
      // Only the delivery fee under the shops (owner, 15 December 2026): no products total, no order total, and no
      // tracking or help entries on this screen.
      expect(find.text('التوصيل'), findsOneWidget);
      expect(find.textContaining('15.00'), findsOneWidget);
      for (final gone in ['إجمالي الطلب', 'كل المنتجات', 'تابع المندوب']) {
        expect(find.text(gone), findsNothing, reason: gone);
      }
      // Design v5: help about this order is on its own page.
      expect(find.text('محتاج مساعدة في الطلب؟'), findsOneWidget);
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
      expect(find.text('فرع خاص قبل سحب الصلاحية'), findsOneWidget);
      expect(find.text('التوصيل'), findsNothing, reason: 'no fee saved yet');
      revoked = true;
      await tester.tap(find.byTooltip('تحديث التفاصيل'));
      await tester.pumpAndSettle();
      expect(find.text('فرع خاص قبل سحب الصلاحية'), findsNothing);
      expect(tester.takeException(), null);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'the order details show what is still in the order, its choices and what replaced what',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      Json item(
        String name,
        int qty,
        int price, {
        int removed = 0,
        String? id,
        String? replaces,
        List<String> options = const [],
      }) => {
        'id': ?id,
        'productNameSnapshot': name,
        'qty': qty,
        'removedQty': removed,
        'unitPricePiasters': price,
        'totalPiasters': qty * price,
        'replacesItemId': replaces,
        'optionsSnapshot': [
          for (final option in options) {'name': option},
        ],
      };
      var ids = true;
      final api = await logged((request) async {
        if (!request.url.path.endsWith('orders/order-1')) {
          return response({'message': 'none'}, 404);
        }
        return response({
          'id': 'order-1',
          'status': 'CONFIRMED',
          'version': 1,
          'isSandbox': false,
          'productsTotalPiasters': 11000,
          'deliveryFeePiasters': 1500,
          'cancellations': <Object>[],
          'vendorOrders': [
            {
              'id': 'vo1',
              'branchLabel': 'فرع المحطة',
              'status': 'PREPARING',
              'itemTotalPiasters': 11000,
              'items': [
                item(
                  'بيتزا',
                  3,
                  9000,
                  removed: 2,
                  id: ids ? 'i1' : null,
                  options: ['كبير', 'زيتون'],
                ),
                item('عصير', 1, 1500, removed: 1, id: ids ? 'i2' : null),
                item('مية', 1, 2000, id: ids ? 'i3' : null, replaces: 'i2'),
              ],
            },
          ],
        });
      });
      addTearDown(api.close);
      Future<void> open() async {
        await tester.pumpWidget(const SizedBox());
        await tester.pumpWidget(
          app(CustomerOrderDetail(api: api, orderId: 'order-1')),
        );
        await tester.pumpAndSettle();
      }

      await open();
      expect(find.text('كبير • زيتون'), findsOneWidget);
      expect(find.text('1×'), findsNWidgets(2), reason: 'pizza and water');
      expect(find.text('0×'), findsOneWidget, reason: 'the juice is out');
      expect(find.text(egp(9000)), findsOneWidget);
      expect(find.text(egp(27000)), findsNothing);
      expect(find.text(egp(2000)), findsOneWidget);
      expect(
        find.text(egp(11000)),
        findsWidgets,
        reason: 'the shop total is the sum of the lines above it',
      );
      expect(find.textContaining('بديل عصير'), findsOneWidget);

      // An older answer without the lines' ids: nothing says «instead of» with no name after it.
      ids = false;
      await open();
      expect(find.text('مية'), findsOneWidget);
      expect(find.textContaining('بديل'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a notice about a real order says when it cannot be opened, and opens its tracking when it is no parcel',
    (tester) async {
      var parcel = 503;
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.contains('/parcels/')) {
          return response({'message': 'none'}, parcel);
        }
        if (path.endsWith('/read')) return response({'read': true});
        if (path.endsWith('notifications')) {
          return response({
            'items': [
              {
                'id': 'n1',
                'kind': 'LIVE_DELIVERED',
                'resourceType': 'ORDER',
                'isSandbox': false,
                'title': 'طلبك وصل',
                'orderId': 'order-1',
                'channel': 'order',
                'read': true,
                'createdAt': '2026-12-22T10:00:00.000Z',
              },
            ],
            'nextBefore': null,
            'unreadOnPage': 0,
          });
        }
        if (path.endsWith('live/customer/orders')) {
          return response(<Object>[]);
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      late BuildContext home;
      await tester.pumpWidget(
        app(
          Builder(
            builder: (context) {
              home = context;
              return const Scaffold(body: Text('الأولى'));
            },
          ),
        ),
      );
      openNotifications(home, api).ignore();
      await tester.pumpAndSettle();
      await tester.tap(find.text('طلبك وصل'));
      await tester.pumpAndSettle();
      expect(find.byType(CustomerOrderTracking), findsNothing);
      expect(find.byType(SnackBar), findsOneWidget);
      expect(find.text('طلبك وصل'), findsOneWidget);

      parcel = 404;
      await tester.pump(const Duration(seconds: 10));
      await tester.pumpAndSettle();
      await tester.tap(find.text('طلبك وصل'));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'orders list shows a new status on its own, without a spinner or a manual refresh',
    (tester) async {
      var status = 'PENDING_CONFIRMATION', reads = 0;
      final api = await logged((request) async {
        // «اطلب أي حاجة» requests refresh with the list too; only the orders' reads are counted here.
        if (request.url.path.contains('anything') ||
            request.url.path.contains('/live/')) {
          return response(<Object>[]);
        }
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
}
