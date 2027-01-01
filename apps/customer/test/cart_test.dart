import 'dart:async';
import 'dart:convert';
import 'dart:io' show HttpDate;

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart' show SentCheckout;
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/cart_store.dart';
import 'package:tayarak_customer/cart_ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/order_tracking.dart';

import 'connected_test.dart' show logged, response, app;

/// A small stand-in for the cart service: products p1 (10.00) and p2 (2.50).
class FakeCart {
  final qty = <String, int>{};
  var version = 1, puts = 0;
  int? refuseNext;

  /// What the region's status answers, and whether an answer waits for [gate] first. Real orders are closed by default.
  Object region = {'open': false};
  var regionStatus = 200;
  Completer<void>? gate;

  /// Extra fields of a line, by product.
  final fields = <String, Map<String, Object?>>{};
  final orders = <Map<String, dynamic>>[];

  /// Every «أكّد الطلب» that arrived: its key and its body. One key is one order, however often it comes.
  final sent = <(String?, String)>[];
  final _made = <String?, String>{};

  /// Confirmations that get no answer: the next [lostAnswers] after the service made the order, the next [lostOrders]
  /// before they reach it.
  var lostAnswers = 0, lostOrders = 0;

  /// The cart waits here before it is read.
  Completer<void>? cartGate;

  /// How far the service's clock is ahead of the phone's; null when it does not say the time.
  Duration? ahead;
  static const prices = {'p1': 1000, 'p2': 250};
  Map<String, dynamic> json() => {
    'id': 'cart',
    'regionId': 'r1',
    'version': version,
    'productsTotalPiasters': qty.entries.fold<int>(
      0,
      (sum, e) => sum + e.value * prices[e.key]!,
    ),
    'items': [
      for (final e in qty.entries)
        {
          'productId': e.key,
          'branchId': 'b1',
          'branchLabel': 'فرع تجريبي',
          'name': e.key == 'p1' ? 'رز' : 'ملح',
          'qty': e.value,
          'observedUnitPricePiasters': prices[e.key],
          'currentUnitPricePiasters': prices[e.key],
          'available': true,
          'priceChanged': false,
          ...?fields[e.key],
        },
    ],
  };
  Future<http.Response> handle(http.Request request) async {
    final answer = await _answer(request);
    if (ahead case final ahead?) {
      answer.headers['date'] = HttpDate.format(DateTime.now().add(ahead));
    }
    return answer;
  }

  Future<http.Response> _answer(http.Request request) async {
    final path = request.url.path;
    if (path.endsWith('customer/addresses')) {
      return response({
        'items': [
          {
            'id': 'a1',
            'label': 'البيت',
            'details': 'شارع تجريبي',
            'version': 0,
            'latitude': 27.18,
            'longitude': 31.18,
          },
        ],
      });
    }
    if (path.endsWith('/quotes')) {
      if ((jsonDecode(request.body) as Map)['cartVersion'] != version) {
        return response({'message': 'Cart empty or changed; reload it'}, 409);
      }
      return response({
        'id': 'q1',
        'isMock': false,
        'currency': 'EGP',
        'productsTotalPiasters': json()['productsTotalPiasters'],
        'deliveryFeePiasters': 1500,
        'expiresAt': DateTime.now()
            .add(const Duration(minutes: 5))
            .toUtc()
            .toIso8601String(),
      }, 201);
    }
    if (path.endsWith('live/orders')) {
      if (lostOrders > 0) {
        lostOrders--;
        throw http.ClientException('lost on the way');
      }
      final key = request.headers['Idempotency-Key'];
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      sent.add((key, request.body));
      if (_made[key] == null) {
        if (body['cartVersion'] != version || qty.isEmpty) {
          return response({'message': 'Cart empty or changed; reload it'}, 409);
        }
        orders.add(body);
        _made[key] = 'o${orders.length}';
        qty.clear();
        version++;
      }
      if (lostAnswers > 0) {
        lostAnswers--;
        throw http.ClientException('the answer was lost');
      }
      return response({'id': _made[key]}, 201);
    }
    if (path.endsWith('live/customer/orders')) return response(<Object>[]);
    if (request.method == 'PUT') {
      puts++;
      if (refuseNext != null) {
        final status = refuseNext!;
        refuseNext = null;
        return response({'message': 'refused'}, status);
      }
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      if (body['expectedVersion'] != version) return response({}, 409);
      final id = request.url.pathSegments.last, n = body['qty'] as int;
      if (n == 0) {
        qty.remove(id);
      } else {
        qty[id] = n;
      }
      version++;
      return response(json());
    }
    if (path.endsWith('/status')) {
      await gate?.future;
      return response(region, regionStatus);
    }
    if (path.endsWith('/orders')) {
      return response({
        'items': <Object>[],
        'pageInfo': {'nextCursor': null},
      });
    }
    if (path.endsWith('/cart')) await cartGate?.future;
    return response(json());
  }
}

/// The cart on a phone tall enough for all of it.
Future<TayarakApi> openCart(WidgetTester tester, FakeCart service) async {
  tester.view.physicalSize = const Size(411, 1400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final api = await logged(service.handle);
  addTearDown(api.close);
  await tester.pumpWidget(app(CustomerCart(api: api)));
  return api;
}

const _open = {
  'liveCashOnDelivery': true,
  'vehicles': ['MOTORCYCLE'],
};

/// The order whose page is open.
String openOrder(WidgetTester tester) => tester
    .widget<CustomerOrderTracking>(find.byType(CustomerOrderTracking))
    .orderId;

Future<void> press(WidgetTester tester, Finder what) async {
  await tester.tap(what);
  await tester.pumpAndSettle();
}

final confirm = find.text('أكّد الطلب');

/// Pulls the page down, which reads the cart again.
Future<void> readAgain(WidgetTester tester) async {
  await tester.fling(find.byType(PageBody), const Offset(0, 500), 1500);
  await tester.pumpAndSettle();
}

const empty = 'السلة لسه فاضية', perhaps = 'ممكن طلبك يكون اتسجّل';

void main() {
  testWidgets(
    'after «أكّد الطلب» the order\'s page opens at once; the cart is read behind it',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..region = _open;
      final api = await openCart(tester, service);
      await tester.pumpAndSettle();
      service.cartGate = Completer<void>();
      await tester.tap(confirm);
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(openOrder(tester), 'o1');
      expect(confirm, findsNothing);
      service.cartGate!.complete();
      await tester.pumpAndSettle();
      expect(CartStore.of(api).count, 0);
      expect(service.orders, hasLength(1));
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the answer to «أكّد الطلب» was lost and the cart comes back empty: the same request finds the order and opens it',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..region = _open
        ..lostAnswers = 1;
      await openCart(tester, service);
      await tester.pumpAndSettle();
      await press(tester, confirm);
      expect(find.byType(CustomerOrderTracking), findsNothing);
      expect(service.sent, hasLength(1));

      await readAgain(tester);
      expect(find.text(empty), findsNothing);
      expect(openOrder(tester), 'o1');
      expect(service.sent, hasLength(2));
      expect(service.sent.first, service.sent.last, reason: 'key and body');
      expect(service.orders, hasLength(1));
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the price ran out after an answer was lost: asking it again finds the order too',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..region = _open
        ..lostAnswers = 1;
      final api = await openCart(tester, service);
      addTearDown(() async {
        service.ahead = Duration.zero;
        await api.regions().catchError((Object _) => <Region>[]);
      });
      await tester.pumpAndSettle();
      await press(tester, confirm);
      service.ahead = const Duration(minutes: 10);
      await api.cart();
      await press(tester, confirm);
      expect(find.text(empty), findsNothing);
      expect(openOrder(tester), 'o1');
      expect(service.sent, hasLength(2));
      expect(service.sent.first, service.sent.last);
      expect(service.orders, hasLength(1));
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'no answer again: the page says that the order may have been made and leads to «طلباتي»',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..region = _open
        ..lostAnswers = 2;
      await openCart(tester, service);
      await tester.pumpAndSettle();
      await press(tester, confirm);
      await readAgain(tester);
      expect(find.text(perhaps), findsOneWidget);
      expect(find.text(empty), findsNothing);
      await press(tester, find.widgetWithText(FilledButton, 'طلباتي'));
      expect(find.byType(CustomerOrders), findsOneWidget);
      // Back on the cart the connection works: the order's page opens.
      await press(tester, find.byTooltip('رجوع'));
      expect(openOrder(tester), 'o1');
      expect(service.sent.toSet(), hasLength(1));
      expect(service.orders, hasLength(1));
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a quantity refused because the order had already emptied the cart leads to that order',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..region = _open
        ..lostAnswers = 1;
      await openCart(tester, service);
      await tester.pumpAndSettle();
      await press(tester, confirm);
      await press(tester, find.byTooltip('زيادة رز'));
      expect(openOrder(tester), 'o1');
      expect(service.sent.toSet(), hasLength(1));
      expect(service.orders, hasLength(1));
      await tester.pumpWidget(const SizedBox());
    },
  );

  test('a confirmation without an answer is kept for this cart and this sign-in only', () async {
    final service = FakeCart()..qty['p1'] = 1;
    final api = await logged(service.handle);
    addTearDown(api.close);
    final store = CartStore.of(api);
    await store.load();
    SentCheckout keep() {
      final sent = SentCheckout(
        key: mutationKey(),
        cartVersion: service.version,
      );
      store.keepUnanswered(sent);
      return sent;
    }

    final first = keep();
    await store.load();
    expect(store.unanswered, [first], reason: 'the cart is as it was');
    expect(store.maybeOrdered, isFalse, reason: 'its products are there');
    expect(await store.setQty('p1', 2), isTrue);
    expect(store.unanswered, isEmpty, reason: 'another quantity');

    // «اطلب تاني» puts products in the cart by itself.
    keep();
    service.qty['p2'] = 1;
    service.version++;
    await store.load();
    expect(store.unanswered, isEmpty, reason: 'more products');

    // An empty cart may be the work of the order, or of the customer who chose another area.
    final last = keep();
    service.qty.clear();
    service.version++;
    await store.load();
    expect(store.unanswered, [last]);
    expect(store.maybeOrdered, isTrue);
    store.replace(Cart.fromJson(service.json()), changed: true);
    expect(store.unanswered, isEmpty);
    expect(store.maybeOrdered, isFalse);

    keep();
    await api.logout();
    expect(store.unanswered, isEmpty, reason: 'signed out');
  });

  testWidgets(
    'a confirmation that got no answer is not sent again once the customer changed the cart, or the service refused it',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..region = _open
        ..lostOrders = 1;
      final api = await openCart(tester, service);
      await tester.pumpAndSettle();
      await press(tester, confirm);
      expect(service.sent, isEmpty, reason: 'it never arrived');
      await press(tester, find.byTooltip('حذف رز'));
      expect(service.qty, isEmpty);
      expect(find.text(empty), findsOneWidget);
      await readAgain(tester);
      expect(find.text(empty), findsOneWidget);
      expect(service.sent, isEmpty, reason: 'the customer emptied it');

      // The cart was emptied somewhere else: the service refuses the old request, and it is not asked twice.
      await CartStore.of(api).setQty('p1', 1);
      await tester.pumpAndSettle();
      service.lostOrders = 1;
      await press(tester, confirm);
      service
        ..qty.clear()
        ..version += 1;
      await readAgain(tester);
      expect(find.text(empty), findsOneWidget);
      expect(service.sent, hasLength(1));
      await readAgain(tester);
      expect(find.text(empty), findsOneWidget);
      expect(service.sent, hasLength(1));
      expect(service.orders, isEmpty);
      await tester.pumpWidget(const SizedBox());
    },
  );

  test(
    'the store shows a tap at once and keeps the service as judge',
    () async {
      final service = FakeCart();
      final api = await logged(service.handle);
      addTearDown(api.close);
      final store = CartStore.of(api);
      expect(
        identical(store, CartStore.of(api)),
        isTrue,
        reason: 'one per app',
      );
      await store.load();
      final first = store.setQty('p1', 2, unitPiasters: 1000);
      expect(store.count, 2, reason: 'shown before the answer');
      expect(store.total, 2000);
      expect(store.bumps, 1);
      expect(await first, isTrue);
      expect(store.cart!.lines.single.qty, 2);
      await store.setQty('p2', 4, unitPiasters: 250);
      expect(store.count, 6);
      expect(store.total, 3000);
      // Refused: the number goes back and the reason is reported.
      final reasons = <String>[];
      final listening = store.errors.listen(reasons.add);
      service.refuseNext = 409;
      final refused = store.setQty('p1', 3);
      expect(store.qtyOf('p1'), 3);
      expect(await refused, isFalse);
      await Future<void>.delayed(Duration.zero);
      expect(store.qtyOf('p1'), 2);
      expect(reasons, hasLength(1));
      await listening.cancel();
    },
  );

  test(
    'taps in a row are sent one at a time, each with the new version',
    () async {
      final service = FakeCart();
      final api = await logged(service.handle);
      addTearDown(api.close);
      final store = CartStore.of(api);
      await store.load();
      final all = [
        store.setQty('p1', 1),
        store.setQty('p1', 2),
        store.setQty('p2', 1),
      ];
      expect(store.count, 3);
      expect(await Future.wait(all), [true, true, true]);
      expect(service.qty, {'p1': 2, 'p2': 1});
      // Two quick taps on one product become one request for the last number.
      expect(service.puts, 2);
    },
  );

  testWidgets('the cart bar shows a counter that follows the cart', (
    tester,
  ) async {
    final service = FakeCart()..qty['p1'] = 2;
    final api = await logged(service.handle);
    addTearDown(api.close);
    await tester.pumpWidget(
      app(
        Scaffold(
          appBar: AppBar(title: const Text('محل')),
          bottomNavigationBar: CartBar(api: api, onOpen: () {}),
        ),
      ),
    );
    // In the app the floating cart reads it first.
    await CartStore.of(api).load();
    await tester.pumpAndSettle();
    expect(find.text('2'), findsWidgets);
    expect(find.text('شوف السلة'), findsOneWidget);
    expect(find.textContaining('20.00'), findsOneWidget);
    CartStore.of(api).setQty('p2', 1, unitPiasters: 250);
    await tester.pump();
    expect(
      find.text('3'),
      findsWidgets,
      reason: 'the counter moves with the tap',
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('22.50'), findsOneWidget);
  });

  testWidgets('removing a line from the cart can be undone', (tester) async {
    final service = FakeCart()..qty['p1'] = 1;
    final api = await logged(service.handle);
    addTearDown(api.close);
    await tester.pumpWidget(app(CustomerCart(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('رز'), findsOneWidget);
    expect(find.text('قطعة واحدة من محل واحد'), findsOneWidget);
    await tester.tap(find.byTooltip('حذف رز'));
    await tester.pumpAndSettle();
    expect(service.qty, isEmpty);
    expect(find.text('السلة لسه فاضية'), findsOneWidget);
    await tester.tap(find.text('تراجع'));
    await tester.pumpAndSettle();
    expect(service.qty, {'p1': 1});
    expect(find.text('رز'), findsOneWidget);
  });

  testWidgets(
    '«تراجع» goes away by itself after a few seconds, and never follows the customer to the order',
    (tester) async {
      final service = FakeCart()
        ..qty.addAll({'p1': 1, 'p2': 1})
        ..region = _open;
      final api = await openCart(tester, service);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('حذف ملح'));
      await tester.pumpAndSettle();
      expect(find.text('تراجع'), findsOneWidget);
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(find.byType(SnackBar), findsNothing);
      expect(service.qty, {'p1': 1});

      CartStore.of(api).setQty('p2', 1);
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('حذف ملح'));
      await tester.pumpAndSettle();
      expect(find.text('تراجع'), findsOneWidget);
      await tester.tap(find.text('أكّد الطلب'));
      await tester.pumpAndSettle();
      expect(service.orders, hasLength(1));
      expect(find.byType(CustomerOrderTracking), findsOneWidget);
      expect(find.text('تراجع'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a line the customer must remove or reduce can be, by a button; only more of it is off',
    (tester) async {
      bool on(String tooltip) =>
          tester
              .widget<IconButton>(
                find.ancestor(
                  of: find.byTooltip(tooltip),
                  matching: find.byType(IconButton),
                ),
              )
              .onPressed !=
          null;
      // The size that was chosen is gone from the shop.
      final service = FakeCart()
        ..qty['p1'] = 2
        ..fields['p1'] = {
          'available': false,
          'optionsProblem': 'Choose a size',
          'priceChanged': true,
          'currentUnitPricePiasters': null,
        };
      await openCart(tester, service);
      await tester.pumpAndSettle();
      expect(on('زيادة رز'), isFalse);
      expect(on('تقليل رز'), isTrue);
      await tester.tap(find.widgetWithText(OutlinedButton, 'احذف المنتج'));
      await tester.pumpAndSettle();
      expect(service.qty, isEmpty);
      expect(find.text('السلة لسه فاضية'), findsOneWidget);
      expect(find.text('تراجع'), findsNothing, reason: 'it cannot come back');

      // The price changed and there is less in the shop: a new price alone would be refused.
      await tester.pumpWidget(const SizedBox());
      service
        ..qty['p1'] = 2
        ..fields['p1'] = {
          'available': false,
          'priceChanged': true,
          'currentUnitPricePiasters': 1200,
        };
      await openCart(tester, service);
      await tester.pumpAndSettle();
      expect(on('زيادة رز'), isFalse);
      expect(find.text('الموافقة على السعر الجديد'), findsNothing);
      service.fields.clear();
      await tester.tap(find.byTooltip('تقليل رز'));
      await tester.pumpAndSettle();
      expect(service.qty, {'p1': 1});
      expect(on('زيادة رز'), isTrue);
    },
  );

  testWidgets(
    'the cart says «closed» only when the service says so: it waits, and offers to try again when no answer came',
    (tester) async {
      final service = FakeCart()
        ..qty['p1'] = 1
        ..gate = Completer<void>()
        ..regionStatus = 503;
      final api = await logged(service.handle);
      addTearDown(api.close);
      // The app has the cart already, as from its red bar.
      await CartStore.of(api).load();
      await tester.pumpWidget(app(CustomerCart(api: api)));
      final closed = find.textContaining('الطلب الحقيقي لسه مش متاح');
      final locked = find.text('الطلب والدفع الحقيقي لسه مقفولين');
      const unknown = 'مقدرناش نعرف الطلب متاح في منطقتك ولا لأ.';
      expect(find.text('رز'), findsOneWidget);
      expect(find.text(unknown), findsNothing);
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('رز'), findsOneWidget);
      for (final said in [closed, locked, find.text(unknown)]) {
        expect(said, findsNothing, reason: 'not known yet');
      }
      service.gate!.complete();
      await tester.pumpAndSettle();
      expect(find.text(unknown), findsOneWidget);
      expect(closed, findsNothing);
      expect(locked, findsNothing);

      service
        ..regionStatus = 200
        ..region = {'liveCashOnDelivery': false};
      await tester.tap(find.widgetWithText(FilledButton, 'جرّب تاني'));
      await tester.pumpAndSettle();
      expect(find.text(unknown), findsNothing);
      expect(closed, findsOneWidget);
      expect(locked, findsOneWidget);
    },
  );

  testWidgets(
    'the red cart bar shows on every tab while the cart has something, above the tabs, and opens the cart',
    (tester) async {
      tester.view.physicalSize = const Size(411, 914);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('/cart')) {
          return response({
            'id': 'c1',
            'regionId': null,
            'version': 0,
            'productsTotalPiasters': 2000,
            'items': [
              {
                'productId': 'p1',
                'branchId': 'b1',
                'branchLabel': 'محل تجريبي',
                'name': 'رز',
                'qty': 2,
                'observedUnitPricePiasters': 1000,
                'currentUnitPricePiasters': 1000,
                'available': true,
                'priceChanged': false,
              },
            ],
          });
        }
        if (path.endsWith('/orders')) {
          return response({
            'items': <Object>[],
            'pageInfo': {'nextCursor': null},
          });
        }
        return response(<Object>[]);
      });
      await tester.pumpWidget(TayarakCustomer(client: api));
      await tester.pumpAndSettle();
      final bar = find.byType(RedCartBar);
      for (final tab in ['الرئيسية', 'عروض', 'طلباتي', 'حسابي']) {
        await tester.tap(find.text(tab).last);
        await tester.pumpAndSettle();
        expect(bar, findsOneWidget, reason: tab);
        // Above the four tabs, never over them.
        expect(
          tester.getRect(bar).bottom,
          lessThan(tester.getTopLeft(find.text('حسابي').last).dy - 20),
          reason: tab,
        );
      }
      expect(find.text('شوف السلة'), findsOneWidget);
      expect(find.textContaining('20.00'), findsOneWidget);

      await tester.tap(bar);
      await tester.pumpAndSettle();
      expect(find.byType(CustomerCart), findsOneWidget);
      expect(bar, findsNothing, reason: 'not over the cart itself');
    },
  );

  testWidgets('an empty cart leads to the shops', (tester) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('/cart')) {
        return response({
          'id': 'c1',
          'regionId': null,
          'version': 0,
          'items': <Object>[],
        });
      }
      return response(<Object>[]);
    });
    addTearDown(api.close);
    await tester.pumpWidget(app(CustomerCart(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('السلة لسه فاضية'), findsOneWidget);
    await tester.tap(find.text('تصفح المحلات'));
    await tester.pumpAndSettle();
    expect(find.byType(CustomerMarket), findsOneWidget);
  });
}
