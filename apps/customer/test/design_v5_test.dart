// Design v5 (owner, 19 December 2026): the food types filter on the server, the rating sits beside the shop's name,
// the time and fee come only from the service's own numbers, and the tracking shows an arrival only when it has one.
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/customer_help.dart';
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

final emptyCart = {
  'id': 'c1',
  'regionId': 'r1',
  'version': 0,
  'items': <Object>[],
};

Map<String, Object?> dish(String id, String? section) => {
  'id': 'p$id',
  'branchId': 'b1',
  'name': 'صنف $id',
  'section': section,
  'pricePiasters': 1000,
};

/// The restaurant's page with these products, on a common phone.
Future<void> menu(
  WidgetTester tester,
  List<Object> products, {
  bool still = false,
}) async {
  tester.view
    ..physicalSize = const Size(411, 800)
    ..devicePixelRatio = 1
    ..padding = const FakeViewPadding(top: 32);
  addTearDown(tester.view.reset);
  if (still) {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
  }
  final api = await logged((request) async {
    final path = request.url.path;
    if (path.endsWith('branches/b1/products')) return response(products);
    if (path.endsWith('/cart')) return response(emptyCart);
    return response({'message': 'none'}, 404);
  });
  addTearDown(api.close);
  await tester.pumpWidget(
    page(CustomerProducts(api: api, branch: Branch.fromJson(grill))),
  );
  await tester.pumpAndSettle();
}

/// The place of the selected tab in the shop's strip of sections.
int chosenTab(WidgetTester tester) => tester
    .widgetList<Semantics>(
      find.descendant(
        of: find.byKey(const Key('shop-sections')),
        matching: find.byWidgetPredicate(
          (w) => w is Semantics && w.properties.selected != null,
        ),
      ),
    )
    .toList()
    .indexWhere((w) => w.properties.selected!);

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
    expect(find.text('مطعمين بتوصيل لحد عندك'), findsOneWidget);
    expect(asked.last.queryParameters.containsKey('cuisine'), isFalse);

    await tester.tap(find.byKey(const ValueKey('cuisine-GRILL')));
    await tester.pumpAndSettle();
    expect(asked.last.queryParameters['cuisine'], 'GRILL');
    expect(asked.last.queryParameters['regionId'], 'r1');
    expect(find.text('مشويات الحاتي'), findsOneWidget);
    expect(find.text('كشري أبو علي'), findsNothing);
    expect(find.text('مطعم واحد بتوصيل لحد عندك'), findsOneWidget);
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

  testWidgets('on a narrow card the delivery price goes down with its sign', (
    tester,
  ) async {
    Future<(Rect, Rect)> priceAndSign(double width) async {
      await tester.pumpWidget(
        page(
          Scaffold(
            body: Align(
              alignment: Alignment.topRight,
              child: SizedBox(
                width: width,
                child: ShopMeta(branch: Branch.fromJson(grill)),
              ),
            ),
          ),
        ),
      );
      return (
        tester.getRect(find.textContaining('توصيل من')),
        tester.getRect(find.byIcon(Icons.delivery_dining_outlined)),
      );
    }

    final (wide, _) = await priceAndSign(700);
    final (price, sign) = await priceAndSign(330);
    expect(price.top, greaterThan(wide.top), reason: 'on the second line');
    expect((sign.center.dy - price.center.dy).abs(), lessThan(4));
    expect(tester.takeException(), isNull);
  });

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
      expect(find.text('هتدفع عند الاستلام'), findsOneWidget);
      expect(find.text(egp(15100)), findsOneWidget);
      // Every shop with its goods, the one that refused marked; the bill is only what comes.
      expect(find.text('2×'), findsOneWidget);
      expect(find.text('اتلغى'), findsOneWidget);
      expect(
        tester.widget<Text>(find.text(egp(20400))).style?.decoration,
        TextDecoration.lineThrough,
      );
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
    'the help answers name buttons a real order has, on the way they describe',
    (tester) async {
      tester.view.physicalSize = const Size(411, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      var status = 'CONFIRMED';
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('api/orders')) {
          return response({
            'items': [
              {
                'id': 'order-0',
                'status': 'DELIVERED',
                'isSandbox': false,
                'productsTotalPiasters': 700,
                'vendorOrderCount': 1,
                'createdAt': '2026-12-01T10:00:00.000Z',
              },
            ],
            'pageInfo': {'nextCursor': null},
          });
        }
        if (!path.endsWith('live/customer/orders')) {
          return response({'message': 'none'}, 404);
        }
        return response([
          {
            'id': 'order-1',
            'status': status,
            'createdAt': '2026-12-22T10:00:00.000Z',
            'destinationText': 'البيت',
            'deliveryFeePiasters': 1500,
            'toPayPiasters': 7500,
            'riderAssigned': true,
            'chatAvailable': status == 'CONFIRMED',
            'canCancel': status == 'CONFIRMED',
            'returnsOpen': status == 'DELIVERED',
            'vendorOrders': [
              {
                'id': 'vo1',
                'status': status == 'CONFIRMED' ? 'PREPARING' : 'PICKED_UP',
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
      });
      addTearDown(api.close);
      final seen = <String>{'طلباتي'};
      void look() {
        for (final e in find.byType(Text).evaluate()) {
          seen.add((e.widget as Text).data ?? '');
        }
        for (final e in find.byType(Tooltip).evaluate()) {
          seen.add((e.widget as Tooltip).message ?? '');
        }
      }

      await tester.pumpWidget(page(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      look();
      await tester.ensureVisible(find.text('تابع الطلب'));
      await tester.tap(find.text('تابع الطلب'));
      await tester.pumpAndSettle();
      look();
      for (final now in ['PICKING_UP', 'DELIVERED']) {
        await tester.pumpWidget(const SizedBox());
        status = now;
        await tester.pumpWidget(
          page(CustomerOrderTracking(api: api, orderId: 'order-1')),
        );
        await tester.pumpAndSettle();
        look();
      }
      await tester.pumpWidget(const SizedBox());
      final named = {
        for (final topic in helpTopics)
          for (final m in RegExp('«([^»]+)»').allMatches(topic.answer)) m[1]!,
      };
      expect(named, isNotEmpty);
      expect(seen, containsAll(named));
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

  testWidgets('of two food types tapped in a row, the last one is listed', (
    tester,
  ) async {
    final first = Completer<void>(), asked = <String?>[];
    var down = false;
    final api = await logged((request) async {
      final path = request.url.path;
      final cuisine = request.url.queryParameters['cuisine'];
      if (path.endsWith('/regions')) {
        return response([
          {'id': 'r1', 'name': 'ديروط'},
        ]);
      }
      if (path.endsWith('/cart')) return response(emptyCart);
      if (!path.endsWith('catalog/branches')) return response({}, 404);
      asked.add(cuisine);
      if (cuisine == 'GRILL') await first.future;
      if (down) return response({'message': 'down'}, 503);
      return response([if (cuisine != 'KOSHARY') grill, koshary]);
    });
    addTearDown(api.close);
    await tester.pumpWidget(
      page(CustomerMarket(api: api, category: 'RESTAURANT')),
    );
    await tester.pumpAndSettle();
    bool chosen(String id) =>
        tester.widget<V5Chip>(find.byKey(ValueKey('cuisine-$id'))).selected;
    await tester.tap(find.byKey(const ValueKey('cuisine-GRILL')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('cuisine-KOSHARY')));
    await tester.pumpAndSettle();
    expect(asked, [null, 'GRILL', 'KOSHARY']);
    first.complete();
    await tester.pumpAndSettle();
    expect(chosen('KOSHARY'), isTrue);
    expect(find.text('كشري أبو علي'), findsOneWidget);
    expect(
      find.text('مشويات الحاتي'),
      findsNothing,
      reason: 'the first answer came last and is dropped',
    );

    // A list that did not come: the chip goes back to the shops on the screen.
    down = true;
    await tester.tap(find.byKey(const ValueKey('cuisine-GRILL')));
    await tester.pumpAndSettle();
    expect(chosen('KOSHARY'), isTrue);
    expect(chosen('GRILL'), isFalse);
    expect(find.text('كشري أبو علي'), findsOneWidget);
    expect(find.byType(Notice), findsOneWidget);
  });

  for (final (sections, each) in [(4, 3), (3, 6)]) {
    testWidgets(
      'a menu of $sections sections with $each products scrolls to its end by finger',
      (tester) async {
        await menu(tester, [
          for (var i = 1; i <= sections; i++)
            for (var j = 0; j < each; j++) dish('$i-$j', 'قسم $i'),
        ]);
        final scroll = tester
            .widget<CustomScrollView>(find.byType(CustomScrollView))
            .controller!;
        final seen = <int>{chosenTab(tester)};
        for (var i = 0; i < 20; i++) {
          final from = scroll.offset;
          await tester.dragFrom(const Offset(200, 700), const Offset(0, -200));
          await tester.pumpAndSettle();
          expect(scroll.offset, greaterThanOrEqualTo(from));
          seen.add(chosenTab(tester));
        }
        expect(scroll.offset, closeTo(scroll.position.maxScrollExtent, 1));
        expect(seen, containsAll([0, 1]), reason: 'the strip follows');
      },
    );
  }

  for (final still in [false, true]) {
    testWidgets(
      'a section\'s tab brings its heading right under the strip${still ? ' without animations' : ''}',
      (tester) async {
        await menu(tester, [
          for (var i = 1; i <= 7; i++)
            for (var j = 0; j < 6; j++) dish('$i-$j', 'قسم $i'),
        ], still: still);
        final strip = find.byKey(const Key('shop-sections'));
        for (final i in [5, 1, 3]) {
          final tab = find.descendant(of: strip, matching: find.text('قسم $i'));
          await tester.ensureVisible(tab);
          await tester.pumpAndSettle();
          await tester.tap(tab);
          await tester.pumpAndSettle();
          expect(chosenTab(tester), i - 1);
          final heading = find.descendant(
            of: find.byType(SliverToBoxAdapter),
            matching: find.text('قسم $i'),
          );
          expect(
            tester.getRect(heading).top - tester.getRect(strip).bottom,
            closeTo(18, 2),
            reason: 'section $i, under its own 18 points of room',
          );
          final at = tester.getRect(tab);
          expect(at.left >= 0 && at.right <= 411, isTrue);
        }
      },
    );
  }

  for (final sections in [1, 4]) {
    testWidgets(
      'back, the shop\'s name and search stay at hand down a menu of $sections sections',
      (tester) async {
        await menu(tester, [
          for (var i = 1; i <= sections; i++)
            for (var j = 0; j < 12; j++) dish('$i-$j', 'قسم $i'),
        ]);
        final name = find.byKey(const Key('shop-bar-name'));
        final back = find.byTooltip('رجوع'), search = find.byTooltip('البحث');
        final from = tester.getRect(back), beside = tester.getRect(search);
        expect(name, findsNothing, reason: 'the sheet says it');

        await tester.dragFrom(const Offset(200, 700), const Offset(0, -600));
        await tester.pumpAndSettle();
        expect(tester.widget<Text>(name).data, 'مشويات الحاتي');
        expect(tester.getRect(back), from);
        expect(tester.getRect(search), beside);
        expect(back.hitTestable(), findsOneWidget);
        expect(search.hitTestable(), findsOneWidget);
        final words = tester.getRect(name);
        expect(words.right <= from.left && words.left >= beside.right, isTrue);
        final strip = find.byKey(const Key('shop-sections'));
        expect(strip, sections > 1 ? findsOneWidget : findsNothing);
        if (sections > 1) {
          expect(tester.getRect(strip).top, greaterThanOrEqualTo(from.bottom));
        }

        await tester.dragFrom(const Offset(200, 300), const Offset(0, 2000));
        await tester.pumpAndSettle();
        expect(name, findsNothing);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets(
    'a section the shop named «منتجات تانية» stays apart from the products without one',
    (tester) async {
      await menu(tester, [
        dish('a', 'وجبات'),
        dish('b', 'منتجات تانية'),
        dish('c', null),
      ]);
      expect(tester.takeException(), isNull);
      expect(find.text('صنف a'), findsOneWidget);
      expect(find.text('صنف b'), findsOneWidget);
      await tester.dragFrom(const Offset(200, 700), const Offset(0, -500));
      await tester.pumpAndSettle();
      expect(find.text('صنف c'), findsOneWidget);
      expect(tester.takeException(), isNull);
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
