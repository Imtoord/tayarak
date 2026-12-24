import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/favorites_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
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

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Json product(String id, [Json change = const {}]) => {
  'kind': 'PRODUCT',
  'id': id,
  'name': 'عيش بلدي',
  'pricePiasters': 1500,
  'vendorName': 'مخبز النور',
  'available': true,
  ...change,
};

Json line(String id, Json change) => {
  'productId': id,
  'name': 'لبن',
  'oldQty': 3,
  'oldUnitPricePiasters': 1000,
  'currentUnitPricePiasters': 1000,
  'orderable': true,
  'reason': null,
  'addableQty': 3,
  ...change,
};

Json preview(List<Json> lines, [int version = 4]) => {
  'orderId': 'order-1',
  'cartVersion': version,
  'lines': lines,
  'totalAtCurrentPricesPiasters': 5000,
};

void main() {
  testWidgets('lists favorites, hides what is unavailable and removes one', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    final removed = <String>[];
    final api = await signedIn((request) async {
      if (request.method == 'DELETE') {
        removed.add(request.url.path);
        expect(request.headers['Idempotency-Key'], isNotEmpty);
        return json({'favorited': false});
      }
      return json({
        'items': [
          product('p1'),
          {'kind': 'PRODUCT', 'id': 'p2', 'available': false},
          {
            'kind': 'BRANCH',
            'id': 'b1',
            'label': 'فرع المعادي',
            'vendorName': 'سوبر ماركت السلام',
            'open': false,
            'available': false,
          },
        ],
      });
    });
    await tester.pumpWidget(app(FavoritesScreen(api: api)));
    await tester.pumpAndSettle();
    // Shops and products each have their tab, with how many are saved; shops come first.
    expect(find.text('محلات 1'), findsOneWidget);
    expect(find.text('سوبر ماركت السلام'), findsOneWidget);
    expect(find.text('مقفول دلوقتي'), findsOneWidget);
    expect(find.text('عيش بلدي'), findsNothing);
    await tester.tap(find.text('منتجات 2'));
    await tester.pumpAndSettle();
    expect(find.text('عيش بلدي'), findsOneWidget);
    expect(find.textContaining('مخبز النور'), findsOneWidget);
    expect(find.text('عنصر مش متاح'), findsOneWidget);
    expect(find.text('مقفول دلوقتي'), findsNothing);
    await tester.tap(find.byTooltip('شيل عيش بلدي من المفضلة'));
    await tester.pumpAndSettle();
    expect(removed.single, endsWith('products/p1'));
    expect(find.text('عيش بلدي'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'opens the shop of a favorite, and nothing for one without a shop',
    (tester) async {
      final shop = {
        'id': 'b1',
        'regionId': 'r1',
        'label': 'فرع المعادي',
        'vendor': {'name': 'مخبز النور', 'category': 'GROCERY'},
        'openNow': true,
        'nextOpensAt': null,
      };
      final api = await signedIn(
        (request) async => json({
          'items': [
            product('p1', {'available': false, 'shop': shop}),
            {'kind': 'PRODUCT', 'id': 'p2', 'available': false, 'shop': null},
          ],
        }),
      );
      final opened = <FavoriteItem>[];
      await tester.pumpWidget(
        app(FavoritesScreen(api: api, onOpen: opened.add)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('عيش بلدي'));
      await tester.tap(find.text('عنصر مش متاح'));
      await tester.pumpAndSettle();
      expect(opened, hasLength(1), reason: 'out of stock still opens its shop');
      expect(opened.single.id, 'p1');
      expect(opened.single.shop!.id, 'b1');
      expect(opened.single.shop!.vendorName, 'مخبز النور');
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets('shows empty, error and offline states with a retry', (
    tester,
  ) async {
    var mode = 'empty';
    final api = await signedIn((request) async {
      if (mode == 'offline') throw http.ClientException('down');
      if (mode == 'error') return json({}, 500);
      return json({'items': []});
    });
    await tester.pumpWidget(app(FavoritesScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('لسه مفيش مفضلة'), findsOneWidget);
    for (final entry in {
      'offline': 'مفيش اتصال بالخدمة. اتأكد من النت وجرّب تاني.',
      'error': 'تعذّر تنفيذ الخطوة. جرّب تاني.',
    }.entries) {
      mode = entry.key;
      await tester.pumpWidget(app(FavoritesScreen(key: UniqueKey(), api: api)));
      await tester.pumpAndSettle();
      expect(find.text(entry.value), findsOneWidget);
      expect(find.text('جرّب تاني'), findsOneWidget);
    }
    mode = 'empty';
    await tester.tap(find.text('جرّب تاني'));
    await tester.pumpAndSettle();
    expect(find.text('لسه مفيش مفضلة'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('the heart changes only after the server agrees', (tester) async {
    final calls = <String>[];
    var fail = false;
    final api = await signedIn((request) async {
      if (request.method == 'GET') {
        return json({
          'items': [product('p1')],
        });
      }
      calls.add('${request.method} ${request.url.path}');
      return fail ? json({}, 409) : json({'favorited': true});
    });
    final set = FavoriteSet(api);
    await set.load();
    await tester.pumpWidget(
      app(
        Scaffold(
          body: Column(
            children: [
              FavoriteHeart(set: set, product: true, id: 'p1', name: 'عيش'),
              FavoriteHeart(set: set, product: false, id: 'b9', name: 'محل'),
            ],
          ),
        ),
      ),
    );
    expect(find.byTooltip('شيل عيش من المفضلة'), findsOneWidget);
    expect(find.byTooltip('ضيف محل للمفضلة'), findsOneWidget);
    await tester.tap(find.byTooltip('ضيف محل للمفضلة'));
    await tester.pumpAndSettle();
    expect(calls.single, endsWith('PUT /api/customer/favorites/branches/b9'));
    expect(find.byTooltip('شيل محل من المفضلة'), findsOneWidget);
    fail = true;
    await tester.tap(find.byTooltip('شيل عيش من المفضلة'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byTooltip('شيل عيش من المفضلة'), findsOneWidget);
    expect(find.textContaining('للحد الأقصى'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'reorder marks unavailable lines and price changes, confirms, then adds once',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 3000);
      addTearDown(tester.view.reset);
      final keys = <String>[], bodies = <Json>[];
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('reorder-preview')) {
          return json(
            preview([
              line('a', {
                'name': 'لبن',
                'currentUnitPricePiasters': 1200,
                'reason': 'PRICE_CHANGED',
              }),
              line('b', {
                'name': 'جبنة',
                'orderable': false,
                'reason': 'OUT_OF_STOCK',
                'addableQty': 0,
                'currentUnitPricePiasters': 900,
              }),
              line('c', {'name': 'عيش', 'addableQty': 2}),
            ]),
          );
        }
        keys.add(request.headers['Idempotency-Key']!);
        bodies.add(jsonDecode(request.body) as Json);
        return keys.length == 1
            ? json({}, 500)
            : json({
                'added': [{}, {}],
                'skipped': [],
                'cartVersion': 5,
              }, 201);
      });
      await tester.pumpWidget(app(ReorderScreen(api: api, orderId: 'order-1')));
      await tester.pumpAndSettle();
      expect(find.text('السعر اتغيّر'), findsOneWidget);
      expect(find.text('خلص من المحل'), findsOneWidget);
      expect(find.text('المتاح 2 بس من 3.'), findsOneWidget);
      expect(find.text('ضيف 2 للسلة'), findsOneWidget);
      for (var i = 0; i < 2; i++) {
        await tester.tap(find.text('ضيف 2 للسلة'));
        await tester.pumpAndSettle();
        expect(find.text('تضيف للسلة؟'), findsOneWidget);
        await tester.tap(find.text('ضيف للسلة'));
        await tester.pumpAndSettle();
      }
      expect(keys, hasLength(2));
      expect(keys.toSet(), hasLength(1));
      expect(bodies.last, {
        'expectedCartVersion': 4,
        'productIds': ['a', 'c'],
      });
      expect(find.text('اتضاف 2 منتج للسلة.'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  for (final refreshed in [false, true]) {
    testWidgets(
      'a reorder whose answer was lost is sent again as it was, and adds once'
      '${refreshed ? ', also after the prices were read again' : ''}',
      (tester) async {
        // A cart that keeps its receipts, as the service does: the same key gets the same answer again.
        var version = 4, inCart = 0, added = 0, lost = true;
        final receipts = <String, Json>{};
        final sent = <(String, Object?)>[];
        final api = await signedIn((request) async {
          if (request.url.path.endsWith('reorder-preview')) {
            return json(
              preview([
                line('a', {'oldQty': 2, 'addableQty': 2}),
                if (version > 4) line('b', {'name': 'عيش'}),
              ], version),
            );
          }
          final key = request.headers['Idempotency-Key']!;
          final body = jsonDecode(request.body) as Json;
          sent.add((key, jsonEncode(body)));
          if (receipts[key] == null) {
            if (body['expectedCartVersion'] != version) return json({}, 409);
            inCart += 2;
            receipts[key] = {
              'added': [{}],
              'skipped': <Json>[],
              'cartVersion': ++version,
            };
          }
          if (lost) throw http.ClientException('Connection closed');
          return json(receipts[key]!, 201);
        });
        await tester.pumpWidget(
          app(
            ReorderScreen(api: api, orderId: 'order-1', onAdded: () => added++),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('ضيف 1 للسلة'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('ضيف للسلة'));
        await tester.pumpAndSettle();
        expect(find.textContaining('مفيش اتصال بالخدمة.'), findsOneWidget);
        expect(inCart, 2);
        lost = false;
        if (refreshed) {
          await tester.fling(find.byType(PageBody), const Offset(0, 400), 1000);
          await tester.pumpAndSettle();
          await tester.tap(find.text('ضيف 2 للسلة'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('ضيف للسلة'));
        } else {
          await tester.tap(find.text('جرّب تاني'));
        }
        await tester.pumpAndSettle();
        // The one press may ask again; whatever goes out is the same command.
        if (find.text('ضيف 2 للسلة').evaluate().isNotEmpty) {
          await tester.tap(find.text('ضيف 2 للسلة'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('ضيف للسلة'));
          await tester.pumpAndSettle();
        }
        expect(inCart, 2, reason: 'the products are in the cart once');
        expect(sent, hasLength(2));
        expect(sent.toSet(), hasLength(1));
        expect(find.text('اتضاف 1 منتج للسلة.'), findsOneWidget);
        expect(added, 1);
        await tester.pumpWidget(const SizedBox());
        api.close();
      },
    );
  }

  testWidgets(
    'reorder says why the prices are new when the cart changed meanwhile, then tells the app what it added',
    (tester) async {
      tester.view.physicalSize = const Size(960, 3600);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      var version = 4, adds = 0, added = 0, opened = 0;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('reorder-preview')) {
          return json(preview([line('a', {})], version));
        }
        if (adds++ == 0) {
          version = 5;
          return json({'message': 'Cart changed'}, 409);
        }
        expect(jsonDecode(request.body)['expectedCartVersion'], 5);
        return json({
          'added': [{}],
          'skipped': [],
          'cartVersion': 6,
        }, 201);
      });
      await tester.pumpWidget(
        app(
          ReorderScreen(
            api: api,
            orderId: 'order-1',
            onAdded: () => added++,
            onCart: (_) => opened++,
          ),
        ),
      );
      await tester.pumpAndSettle();
      Future<void> add() async {
        await tester.tap(find.text('ضيف 1 للسلة'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('ضيف للسلة'));
        await tester.pumpAndSettle();
      }

      const changed = 'السلة اتغيّرت. راجع الأسعار تاني وبعدين كمّل.';
      await add();
      expect(find.text(changed), findsOneWidget);
      expect(added, 0);
      await add();
      expect(find.text(changed), findsNothing);
      expect(find.text('اتضاف 1 منتج للسلة.'), findsOneWidget);
      expect(added, 1);
      await tester.tap(find.text('شوف السلة'));
      expect(opened, 1);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'reorder says so when nothing is available, and can be cancelled',
    (tester) async {
      var posts = 0;
      final api = await signedIn((request) async {
        if (request.method == 'POST' && !request.url.path.endsWith('preview')) {
          posts++;
        }
        return json(
          preview([
            line('a', {'orderable': false, 'reason': 'GONE', 'addableQty': 0}),
          ]),
        );
      });
      await tester.pumpWidget(app(ReorderScreen(api: api, orderId: 'order-1')));
      await tester.pumpAndSettle();
      expect(find.text('المنتج ده اتشال'), findsOneWidget);
      expect(find.text('مفيش حاجة متاحة دلوقتي'), findsOneWidget);
      expect(find.textContaining('ضيف'), findsNothing);
      expect(posts, 0);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
