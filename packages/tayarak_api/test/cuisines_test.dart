import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/cuisines.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';

void main() {
  test('every cuisine the API knows has a name, a picture and English', () {
    const api = [
      'GRILL',
      'KOSHARY',
      'PIZZA',
      'BURGER',
      'CHICKEN',
      'SHAWARMA',
      'CREPE',
      'SANDWICH',
      'BREAKFAST',
      'SEAFOOD',
      'PASTA',
      'ORIENTAL',
      'SWEETS',
      'DRINKS',
    ];
    expect(Cuisine.all.map((c) => c.id), api);
    for (final c in Cuisine.all) {
      expect(c.emoji, isNotEmpty);
      expect(englishTexts.containsKey(c.name), isTrue, reason: c.name);
    }
    expect(Cuisine.of('FALAFEL'), isNull);
    expect(Cuisine.line(['KOSHARY', 'NEW', 'PASTA']), 'كشري • مكرونة');
  });

  test(
    'a shop carries its cuisines, preparation time and lowest delivery fee',
    () {
      final shop = Branch.fromJson({
        'id': 'b1',
        'label': 'فرع',
        'readyInSeconds': 900,
        'deliveryFromPiasters': 1500,
        'vendor': {
          'id': 'v1',
          'name': 'كشري أبو علي',
          'category': 'RESTAURANT',
          'cuisines': ['KOSHARY', 7],
        },
      });
      expect(shop.cuisines, ['KOSHARY']);
      expect(shop.readyInSeconds, 900);
      expect(shop.deliveryFromPiasters, 1500);
      final old = Branch.fromJson({
        'id': 'b2',
        'label': 'x',
        'vendor': {'id': 'v', 'name': 'y', 'category': 'GROCERY'},
      });
      expect(
        [old.cuisines, old.readyInSeconds, old.deliveryFromPiasters],
        [<String>[], null, null],
      );
    },
  );
}
