// Design v5 (owner, 19 December 2026): the food types filter on the server, the rating sits beside the shop's name,
// the time and fee come only from the service's own numbers, and the tracking shows an arrival only when it has one.
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/order_tracking.dart';

import 'connected_test.dart' show logged, response;

Map<String, Object?> shop(
  String id,
  String name, {
  List<String> cuisines = const [],
  int? ready,
  int? fee,
  Map<String, Object?>? rating,
  bool open = true,
}) => {
  'id': id,
  'regionId': 'r1',
  'label': name,
  'openNow': open,
  'readyInSeconds': ?ready,
  'deliveryFromPiasters': ?fee,
  'rating': ?rating,
  'vendor': {
    'id': 'v-$id',
    'name': name,
    'category': 'RESTAURANT',
    'cuisines': cuisines,
  },
};

final grill = shop(
  'b1',
  'مشويات الحاتي',
  cuisines: ['GRILL'],
  ready: 1200,
  fee: 1500,
  rating: {'average': 4.5, 'count': 118},
);
final koshary = shop('b2', 'كشري أبو علي', cuisines: ['KOSHARY']);

Future<TayarakApi> market(List<Uri> asked) => logged((request) async {
  final path = request.url.path;
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'ديروط'},
    ]);
  }
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 0,
      'items': <Object>[],
    });
  }
  if (path.endsWith('catalog/branches')) {
    asked.add(request.url);
    final cuisine = request.url.queryParameters['cuisine'];
    return response([
      if (cuisine == null || cuisine == 'GRILL') grill,
      if (cuisine == null || cuisine == 'KOSHARY') koshary,
    ]);
  }
  return response({'message': 'none'}, 404);
});

Widget page(Widget child) => MaterialApp(
  theme: tayarakTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);

void main() {
  testWidgets('a food type chip asks the service for that food only', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(411, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final asked = <Uri>[];
    final api = await market(asked);
    addTearDown(api.close);
    await tester.pumpWidget(
      page(CustomerMarket(api: api, category: 'RESTAURANT')),
    );
    await tester.pumpAndSettle();
    expect(find.text('المطاعم'), findsOneWidget);
    expect(find.text('2 مطعم بيوصّل لحد عندك'), findsOneWidget);
    expect(asked.last.queryParameters.containsKey('cuisine'), isFalse);

    await tester.tap(find.byKey(const ValueKey('cuisine-GRILL')));
    await tester.pumpAndSettle();
    expect(asked.last.queryParameters['cuisine'], 'GRILL');
    expect(asked.last.queryParameters['regionId'], 'r1');
    expect(find.text('مشويات الحاتي'), findsOneWidget);
    expect(find.text('كشري أبو علي'), findsNothing);
    expect(find.text('1 مطعم بيوصّل لحد عندك'), findsOneWidget);
  });

  testWidgets('the home\'s food type opens the list already filtered', (
    tester,
  ) async {
    final asked = <Uri>[];
    final api = await market(asked);
    addTearDown(api.close);
    await tester.pumpWidget(
      page(
        CustomerMarket(api: api, category: 'RESTAURANT', cuisine: 'KOSHARY'),
      ),
    );
    await tester.pumpAndSettle();
    expect(asked.single.queryParameters['cuisine'], 'KOSHARY');
    expect(find.text('كشري أبو علي'), findsOneWidget);
    expect(find.text('مشويات الحاتي'), findsNothing);
  });

  testWidgets(
    'a shop row: the rating beside the name, and time and fee only from the service',
    (tester) async {
      final asked = <Uri>[];
      final api = await market(asked);
      addTearDown(api.close);
      await tester.pumpWidget(
        page(
          Scaffold(
            body: ListView(
              children: [
                ShopRow(api: api, branch: Branch.fromJson(grill), onTap: () {}),
                ShopRow(
                  api: api,
                  branch: Branch.fromJson(koshary),
                  onTap: () {},
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The rating is on the name's own line, right beside it.
      final name = tester.getRect(find.text('مشويات الحاتي'));
      final stars = tester.getRect(
        find.descendant(
          of: find.ancestor(
            of: find.text('مشويات الحاتي'),
            matching: find.byType(ShopTitle),
          ),
          matching: find.byType(RatingLine),
        ),
      );
      expect((stars.center.dy - name.center.dy).abs(), lessThan(6));
      expect(stars.right, lessThan(name.left), reason: 'beside it, in RTL');
      expect(find.textContaining('4.5'), findsOneWidget);
      expect(find.textContaining('(118)'), findsOneWidget);
      expect(find.text('مشويات'), findsOneWidget, reason: 'its food type');
      expect(find.textContaining('تجهيز ~20 د'), findsOneWidget);
      expect(find.textContaining('توصيل من'), findsOneWidget);
      // The second shop has no rating, preparation time or fee from the service: «جديد», and nothing made up.
      expect(find.textContaining('جديد'), findsOneWidget);
      expect(find.textContaining('تجهيز'), findsOneWidget, reason: 'one shop');
      expect(find.textContaining('توصيل من'), findsOneWidget, reason: 'one');
    },
  );

  testWidgets(
    'the tracking says when the order arrives only when the service has an estimate',
    (tester) async {
      final now = DateTime.utc(2026, 12, 19, 12);
      Map<String, Object?>? eta;
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('live/customer/orders')) {
          return response([
            {
              'id': 'order-1',
              'status': 'OUT_FOR_DELIVERY',
              'createdAt': now.toIso8601String(),
              'destinationText': 'البيت',
              'deliveryFeePiasters': 1500,
              'toPayPiasters': 15100,
              'riderAssigned': true,
              'chatAvailable': true,
              'vendorOrders': [
                {
                  'id': 'vo1',
                  'status': 'PICKED_UP',
                  'version': 1,
                  'itemTotalPiasters': 13600,
                  'items': [
                    {
                      'id': 'line-1',
                      'productNameSnapshot': 'كشري',
                      'qty': 2,
                      'unitPricePiasters': 6800,
                    },
                  ],
                  'branch': {
                    'label': 'فرع ديروط',
                    'vendor': {'name': 'كشري أبو علي'},
                  },
                },
                // This shop refused its part: nothing of it comes, and nothing is paid for it.
                {
                  'id': 'vo2',
                  'status': 'CANCELLED',
                  'version': 1,
                  'itemTotalPiasters': 20400,
                  'items': [
                    {
                      'id': 'line-2',
                      'productNameSnapshot': 'كشري',
                      'qty': 3,
                      'unitPricePiasters': 6800,
                    },
                  ],
                  'branch': {
                    'label': 'فرع ديروط',
                    'vendor': {'name': 'فرن الأمل'},
                  },
                },
              ],
            },
          ]);
        }
        if (path.endsWith('orders/order-1/tracking')) {
          return response({
            'state': 'ON_THE_WAY',
            'mode': 'LIVE',
            'destination': {'lat': 27.5, 'lng': 30.8},
            'pollAfterSeconds': 30,
            'etaState': eta == null ? 'UNKNOWN' : 'LIVE',
            'eta': ?eta,
          });
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      Future<void> open() async {
        await tester.pumpWidget(
          page(
            CustomerOrderTracking(
              api: api,
              orderId: 'order-1',
              showMap: false,
              clock: () => now,
            ),
          ),
        );
        await tester.pumpAndSettle();
      }

      await open();
      expect(find.text('في الطريق ليك'), findsOneWidget);
      expect(find.textContaining('هيوصل'), findsNothing, reason: 'no estimate');
      expect(find.text('هتدفع كاش للمندوب'), findsOneWidget);
      expect(find.textContaining('151.00'), findsOneWidget);
      expect(find.textContaining('2 أصناف'), findsOneWidget);
      expect(find.byTooltip('كلّم المندوب'), findsOneWidget);
      expect(find.text('محتاج مساعدة في الطلب؟'), findsOneWidget);
      // No phone number from the service: no call button.
      expect(find.byIcon(Icons.call), findsNothing);

      eta = {
        'arrivesAt': now.add(const Duration(minutes: 12)).toIso8601String(),
      };
      await tester.pumpWidget(const SizedBox());
      await open();
      expect(
        find.text('هيوصل خلال 12 دقيقة تقريبًا (تقدير، مش وعد)'),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'waiting for the shop: the line says the shop answers first, not that a Rider is being sought',
    (tester) async {
      final now = DateTime.utc(2026, 12, 19, 12);
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('live/customer/orders')) {
          return response([
            {
              'id': 'order-1',
              'status': 'PENDING_CONFIRMATION',
              'createdAt': now.toIso8601String(),
              'destinationText': 'البيت',
              'deliveryFeePiasters': 1500,
              'toPayPiasters': 7500,
              'riderAssigned': false,
              'chatAvailable': false,
              'vendorOrders': [
                {
                  'id': 'vo1',
                  'status': 'PENDING',
                  'version': 0,
                  'itemTotalPiasters': 6000,
                  'branch': {
                    'label': 'فرع ديروط',
                    'vendor': {'name': 'كشري أبو علي'},
                  },
                },
              ],
            },
          ]);
        }
        if (path.endsWith('orders/order-1/tracking')) {
          // Found on the lab trip: the service says WAITING_FOR_RIDER before the shop has answered.
          return response({
            'state': 'WAITING_FOR_RIDER',
            'mode': 'NONE',
            'pollAfterSeconds': 30,
            'etaState': 'UNKNOWN',
          });
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        page(
          CustomerOrderTracking(
            api: api,
            orderId: 'order-1',
            showMap: false,
            clock: () => now,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('المحل هيأكّد الطلب الأول، وبعدها المندوب يتحرك.'),
        findsOneWidget,
      );
      expect(find.text('لسه بندوّر على مندوب لطلبك.'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('the shop page shows only the facts the service gave', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(411, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('/products')) return response(<Object>[]);
      if (path.endsWith('/cart')) {
        return response({
          'id': 'c1',
          'regionId': 'r1',
          'version': 0,
          'items': <Object>[],
        });
      }
      return response({'message': 'none'}, 404);
    });
    addTearDown(api.close);
    await tester.pumpWidget(
      page(CustomerProducts(api: api, branch: Branch.fromJson(grill))),
    );
    await tester.pumpAndSettle();
    expect(find.text('مشويات الحاتي'), findsOneWidget);
    expect(find.text('التوصيل'), findsOneWidget);
    expect(find.textContaining('15.00'), findsOneWidget);
    expect(find.text('~20 د'), findsOneWidget);
    // Shop chat is closed here (the service said no): no «اسأل المحل».
    expect(find.text('اسأل المحل'), findsNothing);

    await tester.pumpWidget(
      page(CustomerProducts(api: api, branch: Branch.fromJson(koshary))),
    );
    await tester.pumpAndSettle();
    expect(find.text('التوصيل'), findsNothing);
    expect(find.text('وقت التجهيز'), findsNothing);
  });
}
