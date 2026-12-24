import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/select.dart';
import 'package:http/http.dart' as http;
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/cart_store.dart';
import 'package:tayarak_customer/connected_customer.dart';

import 'connected_test.dart' show app, logged, response;

Json cart({int qty = 0, int version = 1, String region = 'r1'}) => {
  'id': 'cart',
  'regionId': region,
  'version': version,
  'productsTotalPiasters': qty * 500,
  'items': [
    if (qty > 0)
      {
        'productId': 'p1',
        'branchId': 'b1',
        'branchLabel': 'فرع',
        'name': 'عيش بلدي',
        'qty': qty,
        'observedUnitPricePiasters': 500,
        'currentUnitPricePiasters': 500,
        'available': true,
        'priceChanged': false,
      },
  ],
};

void main() {
  testWidgets('a saved product opens on its own sheet in its shop', (
    tester,
  ) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('products')) {
        return response([
          {'id': 'p1', 'name': 'عيش بلدي', 'pricePiasters': 500},
          {'id': 'p2', 'name': 'جبنة بيضا', 'pricePiasters': 900},
        ]);
      }
      return response(cart());
    });
    addTearDown(api.close);
    final branch = Branch.fromJson({
      'id': 'b1',
      'label': 'فرع',
      'vendor': {'name': 'مخبز', 'category': 'BAKERY'},
    });
    await tester.pumpWidget(
      app(CustomerProducts(api: api, branch: branch, productId: 'p2')),
    );
    await tester.pumpAndSettle();
    expect(find.byType(BottomSheet), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(BottomSheet),
        matching: find.text('جبنة بيضا'),
      ),
      findsWidgets,
    );
    Navigator.of(tester.element(find.byType(BottomSheet))).pop();
    await tester.pumpAndSettle();
    await tester.pumpWidget(
      app(
        CustomerProducts(
          key: UniqueKey(),
          api: api,
          branch: branch,
          productId: 'gone',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byType(BottomSheet),
      findsNothing,
      reason: 'a gone product just opens the shop',
    );
    expect(find.text('المنتج ده مش متاح دلوقتي'), findsOneWidget);
    expect(find.text('عيش بلدي'), findsOneWidget);
  });

  testWidgets('a product far down a long menu still opens on its sheet', (
    tester,
  ) async {
    final pages = <String?>[];
    final api = await logged((request) async {
      if (!request.url.path.endsWith('products')) return response(cart());
      final cursor = request.url.queryParameters['cursor'];
      pages.add(cursor);
      final from = cursor == null ? 0 : int.parse(cursor.substring(1)) + 1;
      return response([
        for (var i = from; i < from + 50 && i < 120; i++)
          {'id': 'p$i', 'name': 'منتج $i', 'pricePiasters': 500},
      ]);
    });
    addTearDown(api.close);
    await tester.pumpWidget(
      app(
        CustomerProducts(
          api: api,
          branch: Branch.fromJson({
            'id': 'b1',
            'label': 'فرع',
            'vendor': {'name': 'مخبز', 'category': 'BAKERY'},
          }),
          productId: 'p110',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(pages, [null, 'p49', 'p99']);
    expect(
      find.descendant(
        of: find.byType(BottomSheet),
        matching: find.text('منتج 110'),
      ),
      findsWidgets,
    );
  });

  testWidgets('one tap adds one unit even when its reply gets lost', (
    tester,
  ) async {
    final sent = <String>[];
    var qty = 0, version = 1;
    final api = await logged((request) async {
      if (request.method == 'PUT') {
        final key = request.headers['Idempotency-Key']!;
        final body = jsonDecode(request.body) as Json;
        // Like the service: the first copy is stored, a repeated key is answered.
        if (!sent.any((line) => line.startsWith(key))) {
          qty = body['qty'] as int;
          version++;
        }
        sent.add('$key ${request.body}');
        if (sent.length == 1) throw http.ClientException('lost reply');
        return response(cart(qty: qty, version: version));
      }
      if (request.url.path.endsWith('products')) {
        return response([
          {'id': 'p1', 'name': 'عيش بلدي', 'pricePiasters': 500},
        ]);
      }
      return response(cart(qty: qty, version: version));
    });
    addTearDown(api.close);
    final branch = Branch.fromJson({
      'id': 'b1',
      'label': 'فرع',
      'vendor': {'name': 'مخبز', 'category': 'BAKERY'},
    });
    await tester.pumpWidget(app(CustomerProducts(api: api, branch: branch)));
    await tester.pumpAndSettle();
    final add = find.byTooltip('إضافة عيش بلدي للسلة');
    // A bakery shows its products in a grid (design v5): the «+» is brought to the middle of the screen, clear of
    // the messages at the bottom.
    Future<void> middle() async {
      await Scrollable.ensureVisible(tester.element(add), alignment: .4);
      await tester.pumpAndSettle();
    }

    await middle();
    await tester.tap(add);
    await tester.pumpAndSettle();
    expect(find.textContaining('مفيش اتصال'), findsOneWidget);
    await middle();
    await tester.tap(add);
    await tester.pumpAndSettle();
    expect(sent, hasLength(2));
    expect(sent[0], sent[1]);
    // In the cart now: the card shows the red stepper, whose minus removes the single unit.
    expect(find.byTooltip('حذف عيش بلدي'), findsOneWidget);
    expect(qty, 1);
    await middle();
    await tester.tap(add);
    await tester.pumpAndSettle();
    expect(qty, 2);
  });

  testWidgets('changing region asks before it empties the cart', (
    tester,
  ) async {
    var qty = 2, version = 1, region = 'r1';
    final api = await logged((request) async {
      final path = request.url.path;
      if (path.endsWith('regions')) {
        return response([
          {'id': 'r1', 'name': 'المنطقة الأولى'},
          {'id': 'r2', 'name': 'المنطقة التانية'},
        ]);
      }
      if (path.endsWith('catalog/branches')) return response([]);
      if (request.method == 'PUT') qty = jsonDecode(request.body)['qty'] as int;
      if (request.method == 'POST') {
        expect(qty, 0);
        region = jsonDecode(request.body)['regionId'] as String;
      }
      if (request.method != 'GET') version++;
      return response(cart(qty: qty, version: version, region: region));
    });
    addTearDown(api.close);
    // The shared cart, which the red bar counts from, was read before the customer came here.
    final store = CartStore.of(api);
    await store.load();
    expect(store.count, 2);
    await tester.pumpWidget(app(CustomerMarket(api: api)));
    await tester.pumpAndSettle();
    Future<void> pick(String answer) async {
      // Design v5: the chosen area is one line; «غيّر المنطقة» opens the picker.
      await tester.tap(find.text('غيّر المنطقة'));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(TayarakSelect<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('المنطقة التانية').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text(answer));
      await tester.pumpAndSettle();
    }

    await pick('أفضل في منطقتي');
    expect((qty, region), (2, 'r1'));
    expect(find.text('التوصيل لـ المنطقة الأولى'), findsOneWidget);
    await pick('فضّي السلة وغيّر');
    expect((qty, region), (0, 'r2'));
    expect((store.count, store.cart?.regionId), (0, 'r2'));
    expect(find.text('التوصيل لـ المنطقة التانية'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('an ended session in the orders tab leads to sign-in', (
    tester,
  ) async {
    final api = await logged((_) async => response({}, 401));
    addTearDown(api.close);
    var signIn = 0;
    await tester.pumpWidget(
      app(CustomerOrders(api: api, onSignIn: () => signIn++)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('الرجوع للحساب'));
    expect(signIn, 1);
  });

  testWidgets(
    'what "اطلب تاني" adds is counted at once, and the cart is one tap away',
    (tester) async {
      var qty = 0;
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/cart')) return response(cart(qty: qty));
        if (path.endsWith('reorder-preview')) {
          return response({
            'orderId': 'order-9',
            'cartVersion': 1,
            'totalAtCurrentPricesPiasters': 1500,
            'lines': [
              {
                'productId': 'p1',
                'name': 'عيش بلدي',
                'oldQty': 3,
                'oldUnitPricePiasters': 500,
                'currentUnitPricePiasters': 500,
                'orderable': true,
                'reason': null,
                'addableQty': 3,
              },
            ],
          });
        }
        if (path.endsWith('/reorder')) {
          qty = 3;
          return response({
            'added': [{}],
            'skipped': <Object>[],
            'cartVersion': 2,
          }, 201);
        }
        return response({'message': 'none'}, 404);
      });
      addTearDown(api.close);
      final store = CartStore.of(api);
      await store.load();
      late BuildContext home;
      await tester.pumpWidget(
        app(
          Builder(
            builder: (context) {
              home = context;
              return const Scaffold(body: Text('طلباتي'));
            },
          ),
        ),
      );
      openReorder(home, api, 'order-9').ignore();
      await tester.pumpAndSettle();
      await tester.tap(find.text('ضيف 1 للسلة'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ضيف للسلة'));
      await tester.pumpAndSettle();
      expect(store.count, 3);
      await tester.tap(find.text('شوف السلة'));
      await tester.pumpAndSettle();
      expect(find.byType(CustomerCart), findsOneWidget);
      expect(find.text('عيش بلدي'), findsOneWidget);
      Navigator.of(tester.element(find.byType(CustomerCart))).pop();
      await tester.pumpAndSettle();
      expect(find.text('طلباتي'), findsOneWidget);
    },
  );

  testWidgets(
    'a previous order offers "اطلب تاني" with a preview and no order is placed',
    (tester) async {
      tester.view.physicalSize = const Size(900, 2400);
      addTearDown(tester.view.reset);
      final posted = <String>[];
      final api = await logged((request) async {
        if (request.url.path.endsWith('reorder-preview')) {
          return response({
            'orderId': 'order-9',
            'cartVersion': 2,
            'totalAtCurrentPricesPiasters': 0,
            'lines': [
              {
                'productId': null,
                'name': 'شاي',
                'oldQty': 1,
                'oldUnitPricePiasters': 700,
                'currentUnitPricePiasters': null,
                'orderable': false,
                'reason': 'GONE',
                'addableQty': 0,
              },
            ],
          });
        }
        if (request.method == 'POST') posted.add(request.url.path);
        return response({
          'items': [
            {
              'id': 'order-9',
              'status': 'DELIVERED',
              'isSandbox': false,
              'productsTotalPiasters': 700,
              'vendorOrderCount': 1,
              'createdAt': '2026-12-01T10:00:00.000Z',
            },
          ],
          'pageInfo': {'nextCursor': null},
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerOrders(api: api)));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('اطلب تاني'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('اطلب تاني'));
      await tester.pumpAndSettle();
      expect(find.text('المنتج ده اتشال'), findsOneWidget);
      expect(find.text('مفيش حاجة متاحة دلوقتي'), findsOneWidget);
      expect(posted.where((path) => !path.endsWith('preview')), isEmpty);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
