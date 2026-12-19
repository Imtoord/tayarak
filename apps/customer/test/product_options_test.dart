import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/product_options.dart';
import 'package:tayarak_customer/cart_store.dart';
import 'package:tayarak_customer/connected_customer.dart';

import 'connected_test.dart' show logged, response, app;

/// A stand-in cart service that prices sizes and add-ons like the API: a size replaces the price, an add-on adds.
class FakeMenu {
  static const sizes = {'s': 8000, 'l': 14000};
  static const extras = {'cheese': 1500, 'olives': 700, 'sausage': 2500};
  static const names = {
    's': 'صغير',
    'l': 'كبير',
    'cheese': 'جبنة زيادة',
    'olives': 'زيتون',
    'sausage': 'سجق',
  };
  final lines = <String, ({List<String> ids, int qty})>{};
  final bodies = <Map<String, dynamic>>[];
  var version = 1;

  static Map<String, dynamic> product() => {
    'id': 'pizza',
    'name': 'بيتزا مارجريتا',
    'pricePiasters': 9000,
    'optionGroups': [
      {
        'id': 'g1',
        'kind': 'SIZE',
        'name': 'الحجم',
        'minChoices': 1,
        'maxChoices': 1,
        'options': [
          {
            'id': 's',
            'name': 'صغير',
            'pricePiasters': 8000,
            'isAvailable': true,
          },
          {
            'id': 'l',
            'name': 'كبير',
            'pricePiasters': 14000,
            'isAvailable': true,
          },
        ],
      },
      {
        'id': 'g2',
        'kind': 'ADDONS',
        'name': 'إضافات',
        'minChoices': 0,
        'maxChoices': 2,
        'options': [
          {
            'id': 'cheese',
            'name': 'جبنة زيادة',
            'pricePiasters': 1500,
            'isAvailable': true,
          },
          {
            'id': 'olives',
            'name': 'زيتون',
            'pricePiasters': 700,
            'isAvailable': true,
          },
          {
            'id': 'sausage',
            'name': 'سجق',
            'pricePiasters': 2500,
            'isAvailable': false,
          },
        ],
      },
    ],
  };

  static int unit(List<String> ids) =>
      ids.fold(9000, (sum, id) => sizes[id] ?? sum) +
      ids.fold(0, (sum, id) => sum + (extras[id] ?? 0));

  Map<String, dynamic> json() => {
    'id': 'cart',
    'regionId': 'r1',
    'version': version,
    'productsTotalPiasters': lines.values.fold<int>(
      0,
      (sum, l) => sum + l.qty * unit(l.ids),
    ),
    'items': [
      for (final l in lines.values)
        {
          'productId': 'pizza',
          'optionIds': l.ids,
          'options': [
            for (final id in [
              ...l.ids.where(sizes.containsKey),
              ...l.ids.where(extras.containsKey),
            ])
              {
                'optionId': id,
                'group': sizes.containsKey(id) ? 'الحجم' : 'إضافات',
                'kind': sizes.containsKey(id) ? 'SIZE' : 'ADDONS',
                'name': names[id],
                'pricePiasters': sizes[id] ?? extras[id],
              },
          ],
          'branchId': 'b1',
          'branchLabel': 'فرع تجريبي',
          'name': 'بيتزا مارجريتا',
          'qty': l.qty,
          'observedUnitPricePiasters': unit(l.ids),
          'currentUnitPricePiasters': unit(l.ids),
          'available': true,
          'priceChanged': false,
        },
    ],
  };

  Future<http.Response> handle(http.Request request) async {
    if (request.url.path.endsWith('products')) return response([product()]);
    if (request.method == 'PUT') {
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      bodies.add(body);
      if (body['expectedVersion'] != version) return response({}, 409);
      final ids = [...(body['optionIds'] as List? ?? const [])].cast<String>()
        ..sort();
      final key = ids.join(','), n = body['qty'] as int;
      if (n == 0) {
        lines.remove(key);
      } else {
        lines[key] = (ids: ids, qty: n);
      }
      version++;
      return response(json());
    }
    if (request.url.path.endsWith('/status')) return response({'open': false});
    return response(json());
  }
}

final branch = Branch.fromJson({
  'id': 'b1',
  'label': 'فرع',
  'vendor': {'name': 'بيتزا تجريبية', 'category': 'RESTAURANT'},
});

void main() {
  testWidgets(
    'the sheet shows the sizes and add-ons, the live total, and adds each choice as its own line',
    (tester) async {
      tester.view
        ..physicalSize = const Size(430, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final service = FakeMenu();
      final api = await logged(service.handle);
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerProducts(api: api, branch: branch)));
      await tester.pumpAndSettle();
      // The card shows the lowest price and opens the sheet instead of adding at once.
      expect(find.textContaining('80.00'), findsWidgets);
      expect(find.byTooltip('اختار وضيف بيتزا مارجريتا'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('choose-pizza')));
      await tester.pumpAndSettle();
      expect(find.byType(BottomSheet), findsOneWidget);
      expect(find.text('الحجم'), findsOneWidget);
      expect(find.text('إضافات'), findsOneWidget);
      final chips = tester.widgetList<OptionRow>(find.byType(OptionRow));
      expect(chips.map((c) => c.selected), [
        true,
        false,
      ], reason: 'the first size is chosen');
      expect(
        tester.getSize(find.byKey(const ValueKey('option-l'))).height,
        greaterThanOrEqualTo(48),
      );
      // A sold-out add-on cannot be ticked.
      expect(find.textContaining('خلصان'), findsOneWidget);
      expect(
        tester
            .widget<CheckboxListTile>(
              find.byKey(const ValueKey('option-sausage')),
            )
            .onChanged,
        isNull,
      );

      await tester.tap(find.byKey(const ValueKey('option-l')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('option-cheese')));
      await tester.pumpAndSettle();
      String unit() => tester
          .widget<Text>(find.byKey(const ValueKey('sheet-unit-price')))
          .data!;
      Finder button(String amount) => find.descendant(
        of: find.byKey(const ValueKey('sheet-add')),
        matching: find.textContaining(amount),
      );
      expect(unit(), contains('155.00'), reason: 'large 140 + cheese 15');
      expect(button('155.00'), findsOneWidget);
      // A second add-on adds its price; a second tap takes it off again.
      await tester.tap(find.byKey(const ValueKey('option-olives')));
      await tester.pumpAndSettle();
      expect(button('162.00'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('option-olives')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('sheet-add')));
      await tester.pumpAndSettle();
      expect(service.bodies.last['optionIds'], ['cheese', 'l']);
      expect(
        service.bodies.last.containsKey('unitPricePiasters'),
        isFalse,
        reason: 'the service prices it',
      );
      expect(
        find.byTooltip('في السلة 1 • ضيف تاني'),
        findsOneWidget,
        reason: 'the card counts every choice',
      );

      // The same product, small and plain: another line.
      await tester.tap(find.byKey(const ValueKey('choose-pizza')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('sheet-add')));
      await tester.pumpAndSettle();
      expect(service.bodies.last['optionIds'], ['s']);
      expect(service.lines.length, 2);
      final store = CartStore.of(api);
      expect(store.productQty('pizza'), 2);
      expect(store.total, 15500 + 8000);

      // The cart shows each line with its choices and keeps its own stepper.
      await tester.pumpWidget(app(CustomerCart(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('كبير + جبنة زيادة'), findsOneWidget);
      expect(find.text('صغير'), findsOneWidget);
      expect(find.byTooltip('حذف بيتزا مارجريتا'), findsNWidgets(2));
    },
  );

  test('a cart line key keeps the choices apart and round-trips', () {
    expect(cartLineKey('p1'), 'p1');
    expect(cartLineKey('p1', ['l', 'cheese']), 'p1|cheese,l');
    expect(
      cartLineKey('p1', ['cheese', 'l']),
      cartLineKey('p1', ['l', 'cheese']),
    );
    final split = splitCartLineKey('p1|cheese,l');
    expect(split.productId, 'p1');
    expect(split.optionIds, ['cheese', 'l']);
    expect(splitCartLineKey('p1').optionIds, isEmpty);
  });
  testWidgets(
    'the chosen size and add-ons survive the sheet rebuilding (QA 2026-12-17)',
    (tester) async {
      tester.view
        ..physicalSize = const Size(430, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final service = FakeMenu();
      final api = await logged(service.handle);
      addTearDown(api.close);
      await tester.pumpWidget(app(CustomerProducts(api: api, branch: branch)));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('choose-pizza')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('option-l')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('option-cheese')));
      await tester.pumpAndSettle();
      // The keyboard (or a scroll, or a cart refresh) rebuilds the sheet's route and runs its builder again.
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      await tester.pumpAndSettle();
      tester.view.resetViewInsets();
      await tester.pumpAndSettle();
      expect(
        tester
            .widgetList<OptionRow>(find.byType(OptionRow))
            .map((c) => c.selected),
        [false, true],
        reason: 'still the large size',
      );
      await tester.tap(find.byKey(const ValueKey('sheet-add')));
      await tester.pumpAndSettle();
      expect(service.bodies.last['optionIds'], ['cheese', 'l']);
    },
  );
}
