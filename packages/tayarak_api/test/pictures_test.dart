import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';

void main() {
  final api = TayarakApi(base: Uri.parse('https://api.synthetic.example/api/'));

  test('a picture already in the bucket loads straight from it', () {
    expect(
      api
          .pictureUrl(
            'cm1',
            link: 'https://pub-1.r2.dev/products/cm1/small.jpg',
            small: true,
          )
          .toString(),
      'https://pub-1.r2.dev/products/cm1/small.jpg',
    );
  });

  test('a picture still on the service loads from the service', () {
    expect(
      api
          .pictureUrl('cm1', link: 'product-images/cm1?size=small', small: true)
          .toString(),
      'https://api.synthetic.example/api/product-images/cm1?size=small',
    );
  });

  test(
    'an older service or an unsafe address falls back to the route by id',
    () {
      for (final link in [
        null,
        '',
        'http://pub-1.r2.dev/x.jpg',
        'https://user:pw@evil.example/x.jpg',
        'javascript:alert(1)',
        '../accounts',
      ]) {
        expect(
          api.pictureUrl('cm 1', link: link, small: true).toString(),
          'https://api.synthetic.example/api/product-images/cm%201?size=small',
          reason: '$link',
        );
      }
      expect(
        api.pictureUrl('cm1').toString(),
        'https://api.synthetic.example/api/product-images/cm1',
      );
    },
  );

  test('products, cart lines and favorites carry both addresses', () {
    final json = {
      'id': 'p1',
      'productId': 'p1',
      'branchId': 'b1',
      'name': 'عيش',
      'pricePiasters': 100,
      'qty': 1,
      'observedUnitPricePiasters': 100,
      'currentUnitPricePiasters': 100,
      'kind': 'PRODUCT',
      'imageId': 'cm1',
      'imageUrl': 'https://pub-1.r2.dev/products/cm1/full.jpg',
      'thumbUrl': 'https://pub-1.r2.dev/products/cm1/small.jpg',
    };
    final product = Product.fromJson(json);
    final line = CartLine.fromJson(json);
    final saved = FavoriteItem.fromJson(json);
    for (final (full, small) in [
      (product.imageUrl, product.thumbUrl),
      (line.imageUrl, line.thumbUrl),
      (saved.imageUrl, saved.thumbUrl),
    ]) {
      expect(full, endsWith('/full.jpg'));
      expect(small, endsWith('/small.jpg'));
    }
  });

  test(
    'a shop carries its logo and cover, and loads them like product pictures',
    () {
      final shop = Branch.fromJson({
        'id': 'b1',
        'label': 'فرع',
        'vendor': {
          'name': 'فرن',
          'category': 'BAKERY',
          'logo': {
            'imageId': 'l1',
            'imageUrl': 'shop-images/l1',
            'thumbUrl': 'shop-images/l1?size=small',
          },
          'cover': {
            'imageId': 'c1',
            'imageUrl': 'https://pub-1.r2.dev/shops/c1/full.jpg',
            'thumbUrl': 'https://pub-1.r2.dev/shops/c1/small.jpg',
          },
        },
      });
      expect(
        api.shopPictureUrl(shop.logo!, small: true).toString(),
        'https://api.synthetic.example/api/shop-images/l1?size=small',
      );
      expect(
        api.shopPictureUrl(shop.cover!).toString(),
        'https://pub-1.r2.dev/shops/c1/full.jpg',
      );
      final older = Branch.fromJson({
        'id': 'b2',
        'label': 'فرع',
        'vendor': {'name': 'فرن', 'category': 'BAKERY'},
      });
      expect([older.logo, older.cover], [null, null]);
      expect(
        api
            .shopPictureUrl(
              PictureLinks.fromJson({'imageId': 'l1', 'thumbUrl': '../admin'}),
              small: true,
            )
            .toString(),
        'https://api.synthetic.example/api/shop-images/l1?size=small',
      );
    },
  );
}
