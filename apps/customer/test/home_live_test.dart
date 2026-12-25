import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/home_live.dart';
import 'package:tayarak_customer/order_tracking.dart';

import 'tracking_map_test.dart' show Line;

http.Response response(Object? value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// The shops of the area as the service lists them: one open, one closed.
List<Map<String, Object?>> get shops => [
  {
    'id': 'b1',
    'regionId': 'r1',
    'label': 'فرع ديروط',
    'openNow': true,
    'vendor': {'id': 'v1', 'name': 'مخبز الفجر', 'category': 'BAKERY'},
  },
  {
    'id': 'b2',
    'regionId': 'r1',
    'label': 'فرع المحطة',
    'openNow': false,
    'vendor': {'id': 'v2', 'name': 'مطعم مقفول', 'category': 'RESTAURANT'},
  },
];

/// [branches] and [orderStatus] are read at every request: what the service answers may change, or fail.
Future<TayarakApi> signedIn(
  List<Map<String, Object?>> orders, {
  List<Map<String, Object?>>? branches,
  int Function()? orderStatus,
  int Function()? branchStatus,
}) async {
  final listed = branches ?? shops;
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      final path = r.url.path;
      if (path.endsWith('login')) {
        return response({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('me')) {
        return response({
          'id': 'c1',
          'displayName': 'عميل',
          'role': 'CUSTOMER',
        });
      }
      if (path.endsWith('live/customer/orders')) {
        final status = orderStatus?.call() ?? 200;
        return response(status == 200 ? orders : {'message': 'x'}, status);
      }
      if (path.endsWith('/cart')) {
        return response({
          'id': 'cart',
          'regionId': 'r1',
          'version': 0,
          'productsTotalPiasters': 0,
          'items': [],
        });
      }
      if (path.endsWith('catalog/branches')) {
        final status = branchStatus?.call() ?? 200;
        return response(status == 200 ? listed : {'message': 'x'}, status);
      }
      return response({'message': 'none'}, 404);
    }),
  );
  await api.login('+10000000000', 'test password 1', requiredRole: 'CUSTOMER');
  return api;
}

/// The phone's screen goes off, and the customer comes back to the app.
Future<void> leaveAndReturn(WidgetTester t) async {
  for (final state in const [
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
}

Map<String, Object?> order(
  String id,
  String shop, {
  String status = 'OUT_FOR_DELIVERY',
  String at = '2026-12-24T10:00:00.000Z',
}) => {
  'id': id,
  'status': status,
  'createdAt': at,
  'destinationText': 'البيت',
  'deliveryFeePiasters': 1500,
  'toPayPiasters': 2500,
  'productsTotalPiasters': 1000,
  'vendorOrders': [
    {
      'id': 'part-$id',
      'status': 'PICKED_UP',
      'version': 1,
      'itemTotalPiasters': 1000,
      'branch': {
        'label': shop,
        'vendor': {'name': shop},
      },
    },
  ],
  'cashLedgerEntries': [],
};

Widget app(Widget child) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: Scaffold(body: ListView(children: [child])),
);

void main() {
  testWidgets(
    'an order on its way shows as the dark bar «طلبك من …», and opens its tracking',
    (t) async {
      final api = await signedIn([
        {
          'id': 'o1',
          'status': 'OUT_FOR_DELIVERY',
          'createdAt': DateTime.now().toIso8601String(),
          'destinationText': 'البيت',
          'deliveryFeePiasters': 1500,
          'toPayPiasters': 2500,
          'productsTotalPiasters': 1000,
          'vendorOrders': [
            {
              'id': 'vo1',
              'status': 'PICKED_UP',
              'version': 1,
              'itemTotalPiasters': 1000,
              'branch': {
                'label': 'فرع ديروط',
                'vendor': {'name': 'مخبز الفجر'},
              },
            },
          ],
          'cashLedgerEntries': [],
        },
      ]);
      await t.pumpWidget(
        app(HomeLiveBar(api: api, region: 'ديروط', onOrders: () {})),
      );
      await t.pumpAndSettle();
      expect(find.textContaining('مخبز الفجر'), findsOneWidget);
      expect(find.textContaining('طلبك من'), findsOneWidget);
      expect(find.text('في الطريق ليك'), findsOneWidget);
      await t.tap(find.byKey(const Key('home-active-order')));
      await t.pumpAndSettle();
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      // The tracking shows the state, the third of four steps, and what is paid in cash.
      expect(find.text('في الطريق ليك'), findsWidgets);
      expect(find.bySemanticsLabel(RegExp('الخطوة 3 من 4')), findsOneWidget);
      expect(find.text('هتدفع عند الاستلام'), findsOneWidget);
      expect(find.textContaining('25.00'), findsWidgets);
      await t.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'two orders on their way: the bar shows the newest, says there is another, and leads to «طلباتي»',
    (t) async {
      final orders = [
        order('o1', 'مخبز الفجر', at: '2026-12-24T10:00:00.000Z'),
        order('o2', 'كشري', status: 'CONFIRMED', at: '2026-12-24T10:10:00.000Z')
          ..['vendorOrders'] = [
            {
              'id': 'part-2',
              'status': 'READY',
              'version': 1,
              'itemTotalPiasters': 1000,
              'branch': {
                'label': 'كشري',
                'vendor': {'name': 'كشري'},
              },
            },
          ],
        order('o0', 'محل قديم', status: 'DELIVERED'),
      ];
      final api = await signedIn(orders);
      addTearDown(api.close);
      var toOrders = 0;
      await t.pumpWidget(
        app(HomeLiveBar(api: api, region: 'ديروط', onOrders: () => toOrders++)),
      );
      await t.pumpAndSettle();
      expect(find.byKey(const Key('home-active-order')), findsOneWidget);
      expect(find.textContaining('كشري'), findsOneWidget);
      expect(find.textContaining('مخبز الفجر'), findsNothing);
      expect(find.text('طلبك جاهز • وطلب كمان'), findsOneWidget);
      await t.tap(find.byKey(const Key('home-active-order')));
      await t.pumpAndSettle();
      expect(toOrders, 1);
      expect(find.byType(CustomerOrderTracking), findsNothing);

      // One of them arrives: the bar is about the other one alone, and opens it.
      orders[1]['status'] = 'DELIVERED';
      await leaveAndReturn(t);
      expect(find.text('في الطريق ليك'), findsOneWidget);
      await t.tap(find.byKey(const Key('home-active-order')));
      await t.pumpAndSettle();
      expect(toOrders, 1);
      expect(
        t
            .widget<CustomerOrderTracking>(find.byType(CustomerOrderTracking))
            .orderId,
        'o1',
      );
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('one failed quiet read keeps the bar of the order on its way', (
    t,
  ) async {
    final orders = [order('o1', 'مخبز الفجر')];
    var status = 200;
    final api = await signedIn(orders, orderStatus: () => status);
    addTearDown(api.close);
    await t.pumpWidget(
      app(HomeLiveBar(api: api, region: 'ديروط', onOrders: () {})),
    );
    await t.pumpAndSettle();
    final bar = find.byKey(const Key('home-active-order'));
    expect(bar, findsOneWidget);
    status = 503;
    await leaveAndReturn(t);
    expect(bar, findsOneWidget, reason: 'nothing new is known');
    // Real orders were closed here: the service says so, and the bar goes.
    status = 403;
    await leaveAndReturn(t);
    expect(bar, findsNothing);
    status = 200;
    await leaveAndReturn(t);
    expect(bar, findsOneWidget);
    orders.clear();
    await leaveAndReturn(t);
    expect(bar, findsNothing, reason: 'delivered');
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('the bar changes at the moment the service says so', (t) async {
    final line = Line.open(), orders = <Map<String, Object?>>[];
    final api = await signedIn(orders);
    await t.pumpWidget(
      app(HomeLiveBar(api: api, region: 'ديروط', onOrders: () {})),
    );
    await t.pumpAndSettle();
    expect(find.byKey(const Key('home-active-order')), findsNothing);
    orders.add(order('o1', 'مخبز الفجر'));
    line.moved();
    await t.pump();
    await t.pump();
    expect(find.byKey(const Key('home-active-order')), findsNothing);
    line.change();
    await t.pump();
    await t.pump();
    expect(find.byKey(const Key('home-active-order')), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('no order on its way: no bar', (t) async {
    final api = await signedIn([
      {
        'id': 'o0',
        'status': 'DELIVERED',
        'createdAt': DateTime.now().toIso8601String(),
        'deliveryFeePiasters': 1500,
        'toPayPiasters': 1500,
        'productsTotalPiasters': 0,
        'vendorOrders': [],
        'cashLedgerEntries': [],
      },
    ]);
    await t.pumpWidget(
      app(HomeLiveBar(api: api, region: 'ديروط', onOrders: () {})),
    );
    await t.pumpAndSettle();
    expect(find.byKey(const Key('home-active-order')), findsNothing);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('«مفتوح دلوقتي»: the shops open now, and only those', (t) async {
    final api = await signedIn([]);
    await t.pumpWidget(
      app(HomeOpenNow(api: api, region: 'ديروط', onAll: () {})),
    );
    await t.pumpAndSettle();
    expect(find.text('مفتوح دلوقتي'), findsOneWidget);
    expect(find.textContaining('مخبز الفجر'), findsWidgets);
    expect(find.textContaining('مطعم مقفول'), findsNothing);
    // A plain list of open shops: no «مميز» badge, and the rating beside the name.
    expect(find.text('مميز'), findsNothing);
    expect(find.textContaining('جديد'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    '«مفتوح دلوقتي» is read again when the customer comes back to it, and every few minutes',
    (t) async {
      final branches = shops;
      var status = 200;
      final api = await signedIn(
        [],
        branches: branches,
        branchStatus: () => status,
      );
      addTearDown(api.close);
      await t.pumpWidget(
        app(HomeOpenNow(api: api, region: 'ديروط', onAll: () {})),
      );
      await t.pumpAndSettle();
      void shows(String open, String closed, String why) {
        expect(find.textContaining(open), findsWidgets, reason: why);
        expect(find.textContaining(closed), findsNothing, reason: why);
      }

      void turnOver() {
        for (final shop in branches) {
          shop['openNow'] = shop['openNow'] != true;
        }
      }

      shows('مخبز الفجر', 'مطعم مقفول', 'at the start');
      turnOver();
      await leaveAndReturn(t);
      shows('مطعم مقفول', 'مخبز الفجر', 'back in the app');

      turnOver();
      Navigator.of(t.element(find.byType(HomeOpenNow)))
          .push(MaterialPageRoute<void>(builder: (_) => const Text('فوقها')))
          .ignore();
      await t.pumpAndSettle();
      Navigator.of(t.element(find.text('فوقها'))).pop();
      await t.pumpAndSettle();
      shows('مخبز الفجر', 'مطعم مقفول', 'the page over it closed');

      turnOver();
      await t.pump(const Duration(minutes: 5));
      await t.pumpAndSettle();
      shows('مطعم مقفول', 'مخبز الفجر', 'the home stayed open');

      // A read that fails says nothing new: the last list stays.
      turnOver();
      status = 503;
      await leaveAndReturn(t);
      shows('مطعم مقفول', 'مخبز الفجر', 'the read failed');
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('another area never shows the shops of the one before it', (
    t,
  ) async {
    var status = 200;
    final api = await signedIn([], branchStatus: () => status);
    addTearDown(api.close);
    Widget home(String region) =>
        app(HomeOpenNow(api: api, region: region, onAll: () {}));
    await t.pumpWidget(home('ديروط'));
    await t.pumpAndSettle();
    expect(find.textContaining('مخبز الفجر'), findsWidgets);
    status = 503;
    await t.pumpWidget(home('القوصية'));
    await t.pumpAndSettle();
    expect(find.textContaining('مخبز الفجر'), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('no area chosen: nothing at all', (t) async {
    final api = await signedIn([]);
    await t.pumpWidget(
      app(
        Column(
          children: [
            HomeOpenNow(api: api, region: null, onAll: () {}),
            HomeLiveBar(api: api, region: null, onOrders: () {}),
          ],
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('مفتوح دلوقتي'), findsNothing);
    expect(find.byKey(const Key('home-active-order')), findsNothing);
    await t.pumpWidget(const SizedBox());
    api.close();
  });
}
