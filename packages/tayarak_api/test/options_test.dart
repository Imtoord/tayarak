import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';

Map<String, dynamic> option(String id, int price, [bool on = true]) => {
  'id': id,
  'name': id,
  'pricePiasters': price,
  'isAvailable': on,
};

final pizza = Product.fromJson({
  'id': 'pizza',
  'name': 'بيتزا',
  'pricePiasters': 9000,
  'optionGroups': [
    {
      'id': 'size',
      'kind': 'SIZE',
      'name': 'الحجم',
      'minChoices': 1,
      'maxChoices': 1,
      'options': [
        option('s', 8000, false),
        option('m', 11000),
        option('l', 14000),
      ],
    },
    {
      'id': 'extras',
      'kind': 'ADDONS',
      'name': 'إضافات',
      'minChoices': 1,
      'maxChoices': 2,
      'options': [
        option('a', 1500),
        option('b', 700),
        option('c', 0),
        option('d', 2500, false),
      ],
    },
  ],
});

void main() {
  test('reads groups, and a product without them is unchanged', () {
    expect(pizza.hasOptions, isTrue);
    expect(pizza.optionGroups.first.size, isTrue);
    expect(pizza.fromPiasters, 11000, reason: 'the cheapest available size');
    final plain = Product.fromJson({
      'id': 'p',
      'name': 'عيش',
      'pricePiasters': 500,
    });
    expect(plain.hasOptions, isFalse);
    expect(plain.fromPiasters, 500);
    expect(choicePiasters(plain, {}), 500);
    expect(choiceProblem(plain, {}), isNull);
    expect(
      () => Product.fromJson({
        'id': 'x',
        'name': 'x',
        'pricePiasters': 1,
        'optionGroups': [
          {
            'id': 'g',
            'kind': 'COLOR',
            'name': 'x',
            'minChoices': 0,
            'maxChoices': 1,
            'options': [option('a', 1)],
          },
        ],
      }),
      throwsA(isA<ApiException>()),
    );
  });

  test('prices like the service: the size replaces the price, add-ons add', () {
    expect(defaultChoice(pizza), {'m'}, reason: 'the first available size');
    expect(choicePiasters(pizza, {'l', 'a', 'b'}), 14000 + 1500 + 700);
    expect(choicePiasters(pizza, {'m', 'c'}), 11000);
  });

  test('explains what is missing and never goes past a limit', () {
    expect(
      choiceProblem(pizza, {'m'}),
      contains('إضافات'),
      reason: 'one add-on is required',
    );
    expect(choiceProblem(pizza, {'a'}), contains('الحجم'));
    expect(choiceProblem(pizza, {'m', 'd'}), isNotNull, reason: 'sold out');
    expect(choiceProblem(pizza, {'m', 'a'}), isNull);
    final sizes = pizza.optionGroups[0], extras = pizza.optionGroups[1];
    var chosen = toggleChoice(pizza, {'m'}, sizes, sizes.options[2]);
    expect(chosen, {'l'}, reason: 'a size replaces the size');
    expect(
      toggleChoice(pizza, chosen, sizes, sizes.options[0]),
      chosen,
      reason: 'a sold-out size',
    );
    chosen = toggleChoice(pizza, chosen, extras, extras.options[0]);
    chosen = toggleChoice(pizza, chosen, extras, extras.options[1]);
    expect(chosen, {'l', 'a', 'b'});
    expect(
      toggleChoice(pizza, chosen, extras, extras.options[2]),
      chosen,
      reason: 'at most two',
    );
    expect(toggleChoice(pizza, chosen, extras, extras.options[0]), {'l', 'b'});
  });

  test('a cart line names its shop, and falls back to the branch label', () {
    Map<String, Object?> line(Map<String, Object?> extra) => {
      'productId': 'p',
      'branchId': 'b',
      'branchLabel': 'فرع ديروط',
      'name': 'كشري',
      'qty': 1,
      'observedUnitPricePiasters': 4500,
      'available': true,
      ...extra,
    };
    expect(
      CartLine.fromJson(line({'vendorName': 'كشري أبو علي'})).shopTitle,
      'كشري أبو علي',
    );
    expect(CartLine.fromJson(line({})).shopTitle, 'فرع ديروط');
    expect(CartLine.fromJson(line({'vendorName': ' '})).shopTitle, 'فرع ديروط');
  });

  test('a cart line carries its choices and its own key', () {
    final cart = Cart.fromJson({
      'id': 'c',
      'version': 1,
      'productsTotalPiasters': 15500 + 11000,
      'items': [
        for (final ids in [
          ['a', 'l'],
          ['m'],
        ])
          {
            'productId': 'pizza',
            'optionIds': ids,
            'options': [
              for (final id in ids)
                {
                  'optionId': id,
                  'group': 'g',
                  'kind': id == 'a' ? 'ADDONS' : 'SIZE',
                  'name': id,
                  'pricePiasters': 1,
                },
            ],
            'branchId': 'b',
            'name': 'بيتزا',
            'qty': 1,
            'observedUnitPricePiasters': ids.length == 2 ? 15500 : 11000,
            'currentUnitPricePiasters': null,
            'available': false,
            'optionsProblem': 'gone',
          },
      ],
    });
    expect(cart.lines.map((l) => l.key), ['pizza|a,l', 'pizza|m']);
    expect(cart.lines.first.options.first.size, isFalse);
    expect(
      cart.lines.last.currentPiasters,
      11000,
      reason: 'no current price: the observed one is shown',
    );
    expect(cart.lines.last.optionsProblem, 'gone');
  });

  test('order lines and reorder lines name their choices', () {
    final line = OrderLine.fromJson({
      'id': 'i',
      'productNameSnapshot': 'بيتزا',
      'optionsSnapshot': [
        {'name': 'كبير'},
        {'name': 'جبنة'},
      ],
      'qty': 1,
      'unitPricePiasters': 100,
    });
    expect(line.label, 'بيتزا (كبير + جبنة)');
    final reorder = ReorderLine.fromJson({
      'productId': 'p',
      'name': 'بيتزا',
      'optionNames': ['كبير'],
      'oldQty': 1,
      'oldUnitPricePiasters': 1,
      'addableQty': 0,
      'reason': 'OPTIONS_CHANGED',
    });
    expect(reorder.label, 'بيتزا (كبير)');
    expect(reorderReasons, contains('OPTIONS_CHANGED'));
  });
}
