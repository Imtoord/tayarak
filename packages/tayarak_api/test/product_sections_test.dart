import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';

Product p(String id, String? section, {String? description}) =>
    Product.fromJson({
      'id': id,
      'name': 'منتج $id',
      'pricePiasters': 100,
      'section': section,
      'description': ?description,
    });

void main() {
  test('groups by section in first-seen order, products without one last', () {
    final groups = productSections([
      p('1', 'مشروبات'),
      p('2', null),
      p('3', 'ألبان'),
      p('4', 'مشروبات'),
      p('5', '  '),
    ]);
    expect(groups.map((g) => g.section).toList(), ['مشروبات', 'ألبان', null]);
    expect(groups.first.products.map((x) => x.id).toList(), ['1', '4']);
    expect(groups.last.products.map((x) => x.id).toList(), ['2', '5']);
  });
  test('an older service without the fields gives one unheaded group', () {
    final groups = productSections([
      Product.fromJson({'id': 'a', 'name': 'x', 'pricePiasters': 1}),
    ]);
    expect(groups.single.section, isNull);
    expect(groups.single.products.single.description, isNull);
  });
}
