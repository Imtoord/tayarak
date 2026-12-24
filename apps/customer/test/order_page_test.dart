// Owner, 24 December 2026: a real order has one page with everything on it (the state, every shop with its goods and
// prices, the bill and, at the end, the cancellation); «طلباتي» says whose goods an order is, what was ordered and
// what it comes to; and the help answers lead to the order itself.
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/customer_help.dart';
import 'package:tayarak_customer/order_tracking.dart';

import 'connected_test.dart' show logged, response;

Json line(
  String name,
  int qty,
  int price, {
  int removed = 0,
  List<String> options = const [],
}) => {
  'id': 'line-$name',
  'productNameSnapshot': name,
  'optionsSnapshot': [
    for (final option in options)
      {'optionId': option, 'name': option, 'pricePiasters': 0},
  ],
  'qty': qty,
  'removedQty': removed,
  'unitPricePiasters': price,
};

Json shop(String name, String status, int goods, List<Json> lines) => {
  'id': 'part-$name',
  'status': status,
  'version': 1,
  'itemTotalPiasters': goods,
  'items': lines,
  'branch': {
    'label': name,
    'addressText': 'شارع المحطة',
    // The service writes a place as text.
    'latitude': '27.5631',
    'longitude': '30.8092',
    'vendor': {'name': name},
  },
};

Json order(
  String status, {
  String id = 'order-1',
  List<Json>? shops,
  Json extra = const {},
}) => {
  'id': id,
  'status': status,
  'version': 1,
  'createdAt': '2026-12-24T10:00:00.000Z',
  'deliveryFeePiasters': 1500,
  'toPayPiasters': status == 'CANCELLED' ? 0 : 24500,
  'canCancel': !const ['DELIVERED', 'CANCELLED', 'DISPUTED'].contains(status),
  'chatAvailable': !const [
    'DELIVERED',
    'CANCELLED',
    'DISPUTED',
  ].contains(status),
  'vendorOrders':
      shops ??
      [
        shop('كشري العربي', 'PENDING', 20000, [
          line('كشري', 5, 4000, options: ['كبير']),
        ]),
        shop('فرن الأمل', 'PENDING', 3000, [line('عيش', 3, 1000)]),
      ],
  ...extra,
};

/// What `GET /api/orders` says of an order.
Json row(String id, String status, {Json extra = const {}}) => {
  'id': id,
  'status': status,
  'isSandbox': false,
  'createdAt': '2026-12-20T10:00:00.000Z',
  'productsTotalPiasters': 20000,
  'goodsPiasters': 20000,
  'vendorOrderCount': 1,
  'canRequestCancellation': false,
  ...extra,
};

/// The service as a customer with [live] orders and [rows] in their list sees it.
class Service {
  Service({this.live = const [], this.rows = const []});
  List<Json> live, rows;
  int reads = 0;

  /// The answer to each step the customer sends, and what the order is then.
  (Json, int) Function(String path)? step;
  final sent = <String>[];
  Json? tracking;

  Future<TayarakApi> open() => logged((request) async {
    final path = request.url.path;
    if (request.method == 'POST') {
      sent.add('$path ${request.body}');
      final (answer, code) = step!(path);
      return response(answer, code);
    }
    if (path.endsWith('live/customer/orders')) {
      reads++;
      final one = request.url.queryParameters['orderId'];
      return response([
        for (final order in live)
          if (one == null || order['id'] == one) order,
      ]);
    }
    if (path.endsWith('/tracking') && tracking != null) {
      return response(tracking!);
    }
    if (path.endsWith('api/orders')) {
      return response({
        'items': rows,
        'pageInfo': {'nextCursor': null},
      });
    }
    return response({'message': 'none'}, 404);
  });
}

Widget app(Widget home, {double scale = 1}) => MaterialApp(
  theme: customerTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
    child: child!,
  ),
  home: home,
);

void main() {
  void phone(WidgetTester t, [Size size = const Size(360, 780)]) {
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
  }

  testWidgets(
    'one page has the state, every shop with its goods and prices, the bill and the cancellation at its end',
    (t) async {
      phone(t, const Size(360, 2400));
      final api = await Service(live: [order('PENDING_CONFIRMATION')]).open();
      addTearDown(api.close);
      await t.pumpWidget(
        app(CustomerOrderTracking(api: api, orderId: 'order-1')),
      );
      await t.pumpAndSettle();
      double y(Finder what) => t.getTopLeft(what).dy;
      final inOrder = [
        find.text('مستني المحلات'),
        find.text(isolate('كشري العربي')).first,
        find.text('كشري'),
        find.text(isolate('فرن الأمل')).first,
        find.text('عيش'),
        find.text('التوصيل'),
        find.text('هتدفع عند الاستلام'),
        find.text('محتاج مساعدة في الطلب؟'),
        find.text('إلغاء الطلب'),
      ];
      for (final (index, what) in inOrder.indexed) {
        expect(what, findsOneWidget);
        if (index > 0) expect(y(inOrder[index - 1]), lessThan(y(what)));
      }
      expect(find.text('5×'), findsOneWidget);
      expect(find.text('كبير'), findsOneWidget);
      for (final amount in [20000, 3000]) {
        // Beside the line, and in the bill.
        expect(find.text(egp(amount)), findsNWidgets(2), reason: '$amount');
      }
      expect(find.text(egp(1500)), findsOneWidget);
      expect(find.text(egp(24500)), findsOneWidget);
      expect(
        find.textContaining('رقم ${isolate(orderCode('order-1'))}'),
        findsOneWidget,
      );
      // Each shop has its own conversation; no second page is offered.
      expect(find.textContaining('كلّم'), findsAtLeastNWidgets(2));
      expect(find.textContaining('التفاصيل'), findsNothing);
      expect(find.textContaining('تفاصيل'), findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );

  for (final refused in [false, true]) {
    testWidgets(
      'a cancellation sent from the end of the page shows its answer: ${refused ? 'why it was refused' : 'the new state at the top'}',
      (t) async {
        phone(t);
        final service = Service(live: [order('PENDING_CONFIRMATION')]);
        service.step = (path) {
          expect(path, endsWith('live/orders/order-1/cancel'));
          if (refused) {
            return ({'message': 'This order is already finished'}, 409);
          }
          service.live = [order('CANCELLED')];
          return ({'orderId': 'order-1', 'status': 'CANCELLED'}, 201);
        };
        final api = await service.open();
        addTearDown(api.close);
        await t.pumpWidget(
          app(CustomerOrderTracking(api: api, orderId: 'order-1')),
        );
        await t.pumpAndSettle();
        final cancel = find.text('إلغاء الطلب');
        await t.scrollUntilVisible(
          cancel,
          300,
          scrollable: find.byType(Scrollable).first,
        );
        await t.pumpAndSettle();
        await t.tap(cancel);
        await t.pumpAndSettle();
        await t.enterText(find.byType(TextField), 'غيّرت رأيي');
        await t.tap(find.byType(FilledButton).last);
        await t.pumpAndSettle();
        expect(service.sent.single, contains('غيّرت رأيي'));
        final answer = refused
            ? find.text('الطلب ده خلص أو اتلغى بالفعل.')
            : find.text('مفيش حاجة تدفعها.');
        expect(answer.hitTestable(), findsOneWidget, reason: 'in sight');
        expect(find.text('إلغاء الطلب'), refused ? findsOne : findsNothing);
        await t.pumpWidget(const SizedBox());
      },
    );
  }

  testWidgets(
    'the page reads the order again when the app comes back to the front, and every 15 seconds',
    (t) async {
      final service = Service(live: [order('PENDING_CONFIRMATION')]);
      final api = await service.open();
      addTearDown(api.close);
      await t.pumpWidget(
        app(CustomerOrderTracking(api: api, orderId: 'order-1')),
      );
      await t.pumpAndSettle();
      expect(service.reads, 1);
      service.live = [
        order(
          'CONFIRMED',
          shops: [
            shop('كشري العربي', 'PREPARING', 20000, [line('كشري', 5, 4000)]),
          ],
        ),
      ];
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        t.binding.handleAppLifecycleStateChanged(state);
      }
      await t.pumpAndSettle();
      expect(service.reads, 2);
      expect(find.text('طلبك بيتجهز'), findsOneWidget);
      await t.pump(const Duration(seconds: 15));
      await t.pumpAndSettle();
      expect(service.reads, 3);
      await t.pumpWidget(const SizedBox());
      await t.pump(const Duration(seconds: 30));
      expect(service.reads, 3, reason: 'nothing after the page closed');
    },
  );

  testWidgets(
    'what the list knows shows at once, and the map keeps its room, so nothing jumps when the answers come',
    (t) async {
      phone(t);
      final known = order('CONFIRMED');
      final service = Service(live: [known])
        ..tracking = {
          'state': 'WAITING_FOR_RIDER',
          'mode': 'LIVE',
          'destination': {'lat': 27.571, 'lng': 30.8253},
          'pickups': <Object>[],
          'pollAfterSeconds': 15,
        };
      final api = await service.open();
      addTearDown(api.close);
      await t.pumpWidget(
        app(
          CustomerOrderTracking(
            api: api,
            orderId: 'order-1',
            known: LiveCustomerOrder.fromJson(known),
            showMap: true,
          ),
        ),
      );
      expect(find.text('المحلات قبلت'), findsOneWidget);
      final top = t.getTopLeft(find.byType(StepBars)).dy;
      expect(find.byType(LinearProgressIndicator), findsNothing);
      await t.pumpAndSettle();
      expect(find.byIcon(Icons.home_rounded), findsOneWidget, reason: 'a map');
      expect(t.getTopLeft(find.byType(StepBars)).dy, top);
      // Both shops stand on the map before any Rider has a route to them.
      expect(find.byIcon(Icons.storefront), findsNWidgets(2));
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'each card in «طلباتي» says whose goods, what was ordered and what it comes to, and opens the page',
    (t) async {
      phone(t, const Size(360, 2200));
      final service = Service(
        live: [
          order('CONFIRMED'),
          order('DELIVERED', id: 'order-2'),
        ],
        rows: [
          row(
            'order-2',
            'DELIVERED',
            extra: {
              'shops': [
                {'name': 'كشري العربي', 'billed': true},
              ],
              'items': [
                {
                  'name': 'كشري',
                  'options': ['كبير'],
                  'qty': 5,
                },
                {'name': 'رز بلبن', 'options': <Object>[], 'qty': 2},
              ],
              'moreItems': 3,
              'totalPiasters': 22200,
            },
          ),
          row(
            'order-3',
            'CANCELLED',
            extra: {
              'fulfilment': 'PICKUP',
              'shops': [
                {'name': 'فرن الأمل', 'billed': true},
              ],
              'items': [
                {'name': 'عيش', 'options': <Object>[], 'qty': 3},
              ],
              'totalPiasters': 3000,
            },
          ),
        ],
      );
      final api = await service.open();
      addTearDown(api.close);
      await t.pumpWidget(app(CustomerOrders(api: api)));
      await t.pumpAndSettle();
      // The one on its way.
      expect(
        find.text('5× ${isolate('كشري (كبير)')}، 3× ${isolate('عيش')}'),
        findsOneWidget,
      );
      expect(find.text('${egp(24500)} بالتوصيل'), findsOneWidget);
      // The delivered one, and one collected at the shop, which has no delivery in its price.
      expect(
        find.text(
          '5× ${isolate('كشري (كبير)')}، 2× ${isolate('رز بلبن')} و3 أصناف كمان',
        ),
        findsOneWidget,
      );
      expect(find.text('${egp(22200)} بالتوصيل'), findsOneWidget);
      expect(find.text('3× ${isolate('عيش')}'), findsOneWidget);
      expect(find.text(egp(3000)), findsOneWidget);
      expect(find.textContaining('طلب من محل'), findsNothing);
      expect(find.textContaining('تفاصيل'), findsNothing);
      // The goods are the way in as well as the shop's name.
      await t.tap(find.textContaining('رز بلبن'));
      await t.pumpAndSettle();
      expect(find.text('استلمت طلبي كله'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'with an older service the card still says it, from the order itself when that is known',
    (t) async {
      phone(t, const Size(360, 2200));
      final service = Service(
        live: [order('DELIVERED')],
        rows: [row('order-1', 'DELIVERED'), row('order-9', 'DELIVERED')],
      );
      final api = await service.open();
      addTearDown(api.close);
      await t.pumpWidget(app(CustomerOrders(api: api)));
      await t.pumpAndSettle();
      expect(find.text('${egp(24500)} بالتوصيل'), findsOneWidget);
      expect(find.textContaining('3× ${isolate('عيش')}'), findsOneWidget);
      // Older than what the service answers with: the shops are counted, and the amount is named for what it is.
      expect(find.text('طلب من محل واحد'), findsOneWidget);
      expect(find.text('منتجات ${egp(20000)}'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the answer about cancelling opens the order that can be cancelled',
    (t) async {
      phone(t, const Size(360, 1600));
      final service = Service(
        live: [
          order('CONFIRMED'),
          order('DELIVERED', id: 'order-2', extra: {'returnsOpen': true}),
          order('DELIVERED', id: 'order-3', extra: {'returnsOpen': false}),
        ],
      );
      final api = await service.open();
      addTearDown(api.close);
      await t.pumpWidget(app(CustomerHelpScreen(api: api)));
      await t.pumpAndSettle();
      final mine = find.textContaining('طلبك من');
      expect(mine, findsNothing, reason: 'under a closed answer');
      await t.tap(find.text('المنتج وصل تالف أو ناقص'));
      await t.pumpAndSettle();
      expect(mine, findsOneWidget);
      expect(find.textContaining(orderCode('order-2')), findsOneWidget);
      await t.tap(find.text('المنتج وصل تالف أو ناقص'));
      await t.pumpAndSettle();
      await t.tap(find.text('عايز ألغي طلبي'));
      await t.pumpAndSettle();
      expect(mine, findsOneWidget);
      expect(find.textContaining(orderCode('order-1')), findsOneWidget);
      await t.tap(mine);
      await t.pumpAndSettle();
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      expect(find.text('إلغاء الطلب', skipOffstage: false), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  for (final (size, scale) in [
    (const Size(320, 568), 1.0),
    (const Size(320, 568), 2.0),
    (const Size(360, 780), 1.3),
  ]) {
    testWidgets(
      'the list and the page fit ${size.width.toInt()} wide at text size $scale',
      (t) async {
        phone(t, size);
        final service = Service(
          live: [order('CONFIRMED')],
          rows: [
            row(
              'order-2',
              'DELIVERED',
              extra: {
                'shops': [
                  {'name': 'سوبر ماركت الهدى والنور الكبير', 'billed': true},
                ],
                'items': [
                  for (final name in ['كشري', 'رز بلبن', 'مياه معدنية'])
                    {
                      'name': name,
                      'options': ['كبير', 'سخن'],
                      'qty': 12,
                    },
                ],
                'moreItems': 14,
                'totalPiasters': 1222200,
              },
            ),
          ],
        );
        final api = await service.open();
        addTearDown(api.close);
        for (final page in [
          CustomerOrders(api: api),
          CustomerOrderTracking(api: api, orderId: 'order-1'),
        ]) {
          await t.pumpWidget(app(page, scale: scale));
          await t.pumpAndSettle();
          for (var i = 0; i < 12; i++) {
            expect(t.takeException(), isNull);
            await t.drag(
              find.byType(Scrollable).first,
              const Offset(0, -400),
              warnIfMissed: false,
            );
            await t.pumpAndSettle();
          }
          await t.pumpWidget(const SizedBox());
        }
      },
    );
  }
}
