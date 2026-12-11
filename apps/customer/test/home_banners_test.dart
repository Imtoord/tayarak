import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/home_banners.dart';

import 'connected_test.dart' show app, logged, response;

const fallback = SizedBox(key: Key('fixed-art'), height: 10);

Map<String, Object?> banner(String id, String title, {bool shop = false}) => {
  'id': id,
  'title': title,
  'imageUrl': 'banner-images/$id',
  'thumbUrl': 'banner-images/$id?size=small',
  'shop': shop
      ? {
          'id': 'b1',
          'regionId': 'r1',
          'label': 'فرع التجمع',
          'vendor': {'id': 'v1', 'name': 'فرن الحارة', 'category': 'BAKERY'},
        }
      : null,
};

void main() {
  testWidgets(
    'shows the region banners, one page each, and opens the shop a banner names',
    (tester) async {
      final asked = <String>[];
      final api = await logged((request) async {
        asked.add(request.url.path);
        if (request.url.path.endsWith('/cart')) {
          return response({
            'id': 'c1',
            'regionId': 'r1',
            'version': 0,
            'items': <Object>[],
          });
        }
        if (request.url.path.endsWith('catalog/banners')) {
          expect(request.url.queryParameters['regionId'], 'r1');
          return response([
            banner('h1', 'خصم على العيش', shop: true),
            banner('h2', 'طيارك وصل منطقتك'),
          ]);
        }
        if (request.url.path.endsWith('/products')) return response(<Object>[]);
        return http.Response('[]', 200);
      });
      await tester.pumpWidget(
        app(
          Scaffold(
            body: ListView(
              children: [
                HomeBanners(api: api, region: 'التجمع', fallback: fallback),
              ],
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(find.byKey(const Key('fixed-art')), findsNothing);
      expect(
        find.bySemanticsLabel('خصم على العيش، افتح فرن الحارة'),
        findsOneWidget,
      );
      expect(find.bySemanticsLabel('بانر 2 من 2'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('خصم على العيش، افتح فرن الحارة'));
      await tester.pumpAndSettle();
      expect(find.byType(CustomerProducts), findsOneWidget);
    },
  );

  testWidgets(
    'keeps the fixed picture when the region has no banners or the service fails',
    (tester) async {
      for (final answer in [
        response(<Object>[]),
        response({'message': 'x'}, 503),
      ]) {
        final api = await logged((request) async {
          if (request.url.path.endsWith('/cart')) {
            return response({
              'regionId': 'r1',
              'version': 0,
              'items': <Object>[],
            });
          }
          return answer;
        });
        await tester.pumpWidget(
          app(HomeBanners(api: api, region: 'التجمع', fallback: fallback)),
        );
        await tester.pump();
        await tester.pump();
        expect(find.byKey(const Key('fixed-art')), findsOneWidget);
      }
    },
  );
}
