import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/home_discovery.dart';

import 'connected_test.dart' show app, logged, response;

Map<String, Object?> shop(String id, String name, String category) => {
  'id': id,
  'regionId': 'r1',
  'label': name,
  'openNow': true,
  'vendor': {'id': 'v$id', 'name': name, 'category': category},
};
const fruit = {
  'id': 'k1',
  'nameAr': 'خضار وفاكهة',
  'nameEn': 'Fruit',
  'emoji': '🥬',
};

/// One area with a fruit shop, a toy shop and a bakery; [kinds] is what the service says of the added kinds.
Future<http.Response> Function(http.Request) service(
  List<String?> asked, {
  Object? kinds = const [fruit],
  bool refuseKind = false,
}) => (request) async {
  final path = request.url.path, query = request.url.queryParameters;
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'ديروط', 'slug': 'd'},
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
  if (path.endsWith('catalog/shop-kinds')) {
    return kinds == null ? response({'message': 'x'}, 404) : response(kinds);
  }
  if (path.endsWith('catalog/home')) {
    return response({
      'categories': <Object>[],
      'shopKinds': ?kinds,
      'featured': <Object>[],
      'offers': {'enabled': false, 'items': <Object>[]},
    });
  }
  if (path.endsWith('catalog/branches')) {
    asked.add(query['kind']);
    if (query['kind'] != null && refuseKind) {
      return response({'message': 'down'}, 503);
    }
    return response([
      shop('b1', 'خضار الحاج', 'OTHER'),
      if (query['kind'] == null) ...[
        shop('b2', 'لعب النور', 'OTHER'),
        shop('b3', 'فرن الحارة', 'BAKERY'),
      ],
    ]);
  }
  return http.Response('[]', 200);
};

bool chosen(WidgetTester tester) =>
    tester.widget<V5Chip>(find.byKey(const ValueKey('kind-k1'))).selected;

void main() {
  testWidgets('the home shows an added kind, and a tap lists its shops only', (
    tester,
  ) async {
    final asked = <String?>[], api = await logged(service(asked));
    RecentlyViewed.attach(
      api,
      RecentlyViewed(api, storage: MemoryRecentStorage()),
    );
    await tester.pumpWidget(
      app(
        Scaffold(
          body: ListView(
            children: [HomeDiscoveryRows(api: api, region: 'ديروط')],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('محلات تانية'), findsOneWidget);
    await tester.tap(find.text('خضار وفاكهة'));
    await tester.pumpAndSettle();
    expect(asked, ['k1']);
    expect(find.widgetWithText(AppBar, 'خضار وفاكهة'), findsOneWidget);
    expect(chosen(tester), isTrue);
    expect(
      tester.getCenter(find.byKey(const ValueKey('kind-k1'))).dx,
      greaterThan(tester.getCenter(find.widgetWithText(V5Chip, 'مطاعم')).dx),
      reason: 'the chosen chip is beside «الكل», not at the far end',
    );
    expect(find.text('خضار الحاج'), findsOneWidget);
    expect(find.text('لعب النور'), findsNothing);

    // «الكل» reads every shop again.
    await tester.tap(find.text('الكل'));
    await tester.pumpAndSettle();
    expect(asked, ['k1', null]);
    expect(chosen(tester), isFalse);
    expect(find.text('لعب النور'), findsOneWidget);
    expect(find.widgetWithText(AppBar, 'المحلات'), findsOneWidget);
  });

  testWidgets('a kind that could not be read puts the chips back', (
    tester,
  ) async {
    final asked = <String?>[];
    final api = await logged(service(asked, refuseKind: true));
    await tester.pumpWidget(app(CustomerMarket(api: api, category: 'OTHER')));
    await tester.pumpAndSettle();
    expect(find.text('فرن الحارة'), findsNothing);
    final chip = find.byKey(const ValueKey('kind-k1'));
    await tester.ensureVisible(chip);
    await tester.pumpAndSettle();
    await tester.tap(chip);
    await tester.pumpAndSettle();
    expect(asked, [null, 'k1']);
    expect(chosen(tester), isFalse);
    expect(find.text('لعب النور'), findsOneWidget);
    expect(find.widgetWithText(AppBar, 'محلات متنوعة'), findsOneWidget);
  });

  testWidgets('an older service without added kinds changes nothing', (
    tester,
  ) async {
    final asked = <String?>[];
    final api = await logged(service(asked, kinds: null));
    await tester.pumpWidget(app(CustomerMarket(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('فرن الحارة'), findsOneWidget);
    expect(find.byKey(const ValueKey('kind-k1')), findsNothing);
    expect(tester.takeException(), isNull);
    expect(
      HomeDiscovery.fromJson({
        'categories': <Object>[],
        'featured': <Object>[],
        'offers': {'enabled': false},
      }).shopKinds,
      isEmpty,
    );
  });
}
