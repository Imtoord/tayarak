import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/promotion_field.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_offers.dart';

import 'connected_test.dart' show app, logged, response;

Map<String, Object?> shop(String id, String name, {bool open = true}) => {
  'id': id,
  'regionId': 'r1',
  'label': 'فرع $id',
  'openNow': open,
  'vendor': {'id': 'v$id', 'name': name, 'category': 'RESTAURANT'},
};

Map<String, Object?> deal(
  String id,
  String name, {
  int price = 4000,
  int was = 5500,
  int maxQty = 99,
  bool options = false,
  bool open = true,
}) => {
  'id': id,
  'branchId': 'b1',
  'name': name,
  'description': 'قطعتين فراخ وبطاطس',
  'pricePiasters': price,
  'wasPricePiasters': was,
  'offerEndsAt': '2030-01-01T10:00:00.000Z',
  'imageId': null,
  'imageUrl': null,
  'thumbUrl': null,
  'maxQty': maxQty,
  'optionGroups': options
      ? [
          {
            'id': 'g1',
            'kind': 'ADDONS',
            'name': 'صوص',
            'minChoices': 1,
            'maxChoices': 1,
            'position': 0,
            'options': [
              {
                'id': 'o1',
                'name': 'توم',
                'pricePiasters': 0,
                'isAvailable': true,
                'position': 0,
              },
            ],
          },
        ]
      : <Object>[],
  'branch': shop('b1', 'مطعم الحارة', open: open),
};

final discount = {
  'id': 'd1',
  'code': 'SHOP-20',
  'kind': 'PERCENT_GOODS',
  'amountPiasters': null,
  'percentBps': 2000,
  'maxDiscountPiasters': 5000,
  'minGoodsPiasters': 10000,
  'endsAt': '2030-01-01T10:00:00.000Z',
  'branch': shop('b1', 'مطعم الحارة'),
};

Future<http.Response> Function(http.Request) service({
  Map<String, Object?>? offers,
  String? region = 'r1',
  List<String>? puts,
}) => (request) async {
  final path = request.url.path;
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': region,
      'version': 0,
      'items': <Object>[],
    });
  }
  if (path.endsWith('catalog/regions/r1/offers')) {
    return response(
      offers ??
          {
            'deals': [deal('p1', 'وجبة توفير')],
            'discounts': [discount],
            'discountsEnabled': true,
          },
    );
  }
  if (request.method == 'PUT' && path.contains('cart/items/')) {
    final qty = jsonDecode(request.body)['qty'] as int;
    puts?.add('${path.split('/').last} x$qty');
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 1,
      'items': [
        {
          'productId': 'p1',
          'branchId': 'b1',
          'name': 'وجبة توفير',
          'qty': qty,
          'observedUnitPricePiasters': 4000,
          'currentUnitPricePiasters': 4000,
          'available': true,
        },
      ],
      'productsTotalPiasters': qty * 4000,
    });
  }
  if (path.endsWith('branches/b1/products')) {
    return response([deal('p1', 'وجبة توفير')]);
  }
  return response(<Object>[]);
};

Widget page(TayarakApi api, {VoidCallback? onBrowse, VoidCallback? onSignIn}) =>
    app(
      Scaffold(
        body: CustomerOffersPage(
          api: api,
          region: 'التجمع',
          onSignIn: onSignIn ?? () {},
          onBrowseShops: onBrowse ?? () {},
        ),
      ),
    );

void main() {
  testWidgets('lists codes and deals with the old price struck out', (
    tester,
  ) async {
    final api = await logged(service());
    await tester.pumpWidget(page(api));
    await tester.pumpAndSettle();
    // Design v5: the deals first, under the area's first code as a gold card.
    expect(find.text('وجبات بعرض'), findsOneWidget);
    expect(find.text('عروض المحلات'), findsOneWidget);
    expect(find.text('خصم 20% على المنتجات، لحد ${egp(5000)}'), findsOneWidget);
    expect(find.text('وجبة توفير'), findsOneWidget);
    final old = tester.widget<Text>(find.text(egp(5500)));
    expect(old.style?.decoration, TextDecoration.lineThrough);
    // How much it takes off, worked out from its own two prices.
    expect(find.text('خصم 27%'), findsOneWidget);
    // The codes have their own half of the tab.
    await tester.tap(find.text('خصومات المحلات'));
    await tester.pumpAndSettle();
    expect(find.text('أكواد خصم'), findsOneWidget);
    expect(find.text('SHOP-20'), findsOneWidget);
    expect(find.text('وجبة توفير'), findsNothing);
  });

  testWidgets('a deal goes into the cart, more than one at once', (
    tester,
  ) async {
    final puts = <String>[];
    final api = await logged(service(puts: puts));
    await tester.pumpWidget(page(api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('وجبة توفير'));
    await tester.pumpAndSettle();
    expect(find.text('قطعتين فراخ وبطاطس'), findsOneWidget);
    await tester.tap(find.byTooltip('زيادة وجبة توفير'));
    await tester.pump();
    await tester.tap(find.byTooltip('زيادة وجبة توفير'));
    await tester.pump();
    expect(find.text('ضيف للسلة • ${egp(12000)}'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('deal-add')));
    await tester.pumpAndSettle();
    expect(puts, ['p1 x3'], reason: 'the product\'s own price; one request');
    expect(find.text('اتضاف وجبة توفير للسلة'), findsOneWidget);
  });

  testWidgets('never more than the stock, and nothing while the shop is shut', (
    tester,
  ) async {
    final api = await logged(
      service(
        offers: {
          'deals': [
            deal('p1', 'وجبة توفير', maxQty: 2),
            deal('p2', 'وجبة مقفولة', open: false),
          ],
          'discounts': <Object>[],
          'discountsEnabled': false,
        },
      ),
    );
    await tester.pumpWidget(page(api));
    await tester.pumpAndSettle();
    expect(find.text('أكواد خصم'), findsNothing);
    await tester.tap(find.text('وجبة توفير'));
    await tester.pumpAndSettle();
    for (var i = 0; i < 3; i++) {
      await tester.tap(find.byTooltip('زيادة وجبة توفير'));
      await tester.pump();
    }
    expect(find.text('ضيف للسلة • ${egp(8000)}'), findsOneWidget);
    expect(find.text('ده أقصى عدد متاح دلوقتي'), findsOneWidget);
    Navigator.pop(tester.element(find.byKey(const ValueKey('deal-add'))));
    await tester.pumpAndSettle();
    await tester.tap(find.text('وجبة مقفولة'));
    await tester.pumpAndSettle();
    expect(find.text('المحل مقفول دلوقتي'), findsOneWidget);
    final add = tester.widget<ButtonStyleButton>(
      find.ancestor(
        of: find.text('المحل مقفول دلوقتي'),
        matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
      ),
    );
    expect(add.onPressed, isNull);
  });

  testWidgets('a deal with choices opens its shop on the product', (
    tester,
  ) async {
    final api = await logged(
      service(
        offers: {
          'deals': [deal('p1', 'وجبة توفير', options: true)],
          'discountsEnabled': false,
        },
      ),
    );
    await tester.pumpWidget(page(api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('وجبة توفير'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('deal-add')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('deal-choose')));
    await tester.pumpAndSettle();
    expect(find.byType(CustomerProducts), findsOneWidget);
  });

  testWidgets('a discount opens its shop and keeps the code for checkout', (
    tester,
  ) async {
    final api = await logged(service());
    await tester.pumpWidget(page(api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('خصم 20% على المنتجات، لحد ${egp(5000)}'));
    await tester.pumpAndSettle();
    expect(find.text('لطلب من ${egp(10000)}'), findsOneWidget);
    expect(find.bySemanticsLabel('انسخ الكود SHOP-20'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('discount-order')));
    await tester.pumpAndSettle();
    expect(ChosenPromotion.of(api), 'SHOP-20');
    expect(find.byType(CustomerProducts), findsOneWidget);
  });

  testWidgets('a code of every shop opens the shops list', (tester) async {
    var browsed = 0;
    final api = await logged(
      service(
        offers: {
          'deals': <Object>[],
          'discounts': [
            {...discount, 'branch': null},
          ],
          'discountsEnabled': true,
        },
      ),
    );
    await tester.pumpWidget(page(api, onBrowse: () => browsed++));
    await tester.pumpAndSettle();
    expect(find.text('على كل المحلات في منطقتك'), findsOneWidget);
    await tester.tap(find.text('على كل المحلات في منطقتك'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('discount-order')));
    await tester.pumpAndSettle();
    expect(browsed, 1);
  });

  testWidgets('says so when there are no offers, no region or no sign-in', (
    tester,
  ) async {
    final empty = await logged(
      service(
        offers: {
          'deals': <Object>[],
          'discounts': [discount],
          'discountsEnabled': false,
        },
      ),
    );
    await tester.pumpWidget(page(empty));
    await tester.pumpAndSettle();
    expect(
      find.text('مفيش عروض دلوقتي'),
      findsOneWidget,
      reason: 'codes stay hidden while D12 is open',
    );

    final nowhere = await logged(service(region: null));
    await tester.pumpWidget(page(nowhere));
    await tester.pumpAndSettle();
    expect(find.text('اختار منطقتك الأول'), findsOneWidget);

    var signIn = 0;
    final out = TayarakApi(base: Uri.parse('https://api.example.com/api/'));
    await tester.pumpWidget(page(out, onSignIn: () => signIn++));
    await tester.pumpAndSettle();
    await tester.tap(find.text('تسجيل الدخول'));
    expect(signIn, 1);
  });

  for (final scale in [2.0, 1.0]) {
    testWidgets('large text ($scale) fits and every target is big enough', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      tester.view.physicalSize = const Size(360 * 3, 740 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final api = await logged(service());
      await tester.pumpWidget(
        MediaQuery(
          data: MediaQueryData(
            size: const Size(360, 740),
            textScaler: TextScaler.linear(scale),
          ),
          child: page(api),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await tester.scrollUntilVisible(find.text('وجبة توفير'), 200);
      await tester.ensureVisible(find.text('وجبة توفير'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('وجبة توفير'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      Navigator.pop(tester.element(find.byKey(const ValueKey('deal-add'))));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('خصومات المحلات'), -200);
      await tester.tap(find.text('خصومات المحلات'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('SHOP-20'), 200);
      await tester.tap(find.text('SHOP-20'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      handle.dispose();
    });
  }
}
