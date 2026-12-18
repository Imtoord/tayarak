import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/home_banners.dart';

import 'connected_test.dart' show app, logged, response;

const fallback = SizedBox(key: Key('fixed-art'), height: 10);

/// Text on the card now shown (the unseen copies that set the height do not count).
Finder shown(String text) =>
    find.descendant(of: find.byType(PageView), matching: find.text(text));

Map<String, Object?> banner(
  String id,
  String title, {
  bool shop = false,
  String? caption,
  String? badge,
}) => {
  'id': id,
  'title': title,
  'caption': caption,
  'badge': badge,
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
                HomeBanners(
                  api: api,
                  region: 'التجمع',
                  fallbacks: const [fallback],
                ),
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
          app(
            HomeBanners(
              api: api,
              region: 'التجمع',
              fallbacks: const [fallback],
            ),
          ),
        );
        await tester.pump();
        await tester.pump();
        expect(find.byKey(const Key('fixed-art')), findsOneWidget);
      }
    },
  );

  // Owner, 17 December 2026: the banners move by themselves every two seconds.
  // Time passes in small steps, so each slide's animation runs as it would on a phone.
  Future<void> steps(WidgetTester tester, Duration total) async {
    for (
      var t = Duration.zero;
      t < total;
      t += const Duration(milliseconds: 100)
    ) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<double> pageAfter(
    WidgetTester tester, {
    required Duration wait,
    bool still = false,
  }) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('/cart')) {
        return response({'regionId': 'r1', 'version': 0, 'items': <Object>[]});
      }
      if (request.url.path.endsWith('catalog/banners')) {
        return response([
          banner('h1', 'واحد'),
          banner('h2', 'اتنين'),
          banner('h3', 'تلاتة'),
        ]);
      }
      return http.Response('[]', 200);
    });
    await tester.pumpWidget(
      app(
        Scaffold(
          body: Builder(
            builder: (context) => MediaQuery(
              data: MediaQuery.of(context).copyWith(disableAnimations: still),
              child: HomeBanners(
                api: api,
                region: 'التجمع',
                fallbacks: const [fallback],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    await steps(tester, wait + const Duration(seconds: 1));
    return tester.widget<PageView>(find.byType(PageView)).controller!.page!;
  }

  testWidgets('moves to the next banner every two seconds and starts again', (
    tester,
  ) async {
    expect(await pageAfter(tester, wait: const Duration(seconds: 2)), 1);
    await tester.pumpWidget(const SizedBox());
    expect(await pageAfter(tester, wait: const Duration(seconds: 6)), 0);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('holds still when the phone asks for less motion', (
    tester,
  ) async {
    expect(
      await pageAfter(tester, wait: const Duration(seconds: 4), still: true),
      0,
    );
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('holds still while a finger is on it', (tester) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('/cart')) {
        return response({'regionId': 'r1', 'version': 0, 'items': <Object>[]});
      }
      if (request.url.path.endsWith('catalog/banners')) {
        return response([banner('h1', 'واحد'), banner('h2', 'اتنين')]);
      }
      return http.Response('[]', 200);
    });
    await tester.pumpWidget(
      app(
        Scaffold(
          body: HomeBanners(
            api: api,
            region: 'التجمع',
            fallbacks: const [fallback],
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    final finger = await tester.startGesture(
      tester.getCenter(find.byType(PageView)),
    );
    await steps(tester, const Duration(seconds: 5));
    expect(tester.widget<PageView>(find.byType(PageView)).controller!.page, 0);
    await finger.up();
    await steps(tester, const Duration(seconds: 1));
    expect(tester.widget<PageView>(find.byType(PageView)).controller!.page, 0);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('draws the words staff wrote on the picture', (tester) async {
    final api = await logged((request) async {
      if (request.url.path.endsWith('/cart')) {
        return response({'regionId': 'r1', 'version': 0, 'items': <Object>[]});
      }
      if (request.url.path.endsWith('catalog/banners')) {
        return response([
          banner(
            'h1',
            'عروض',
            caption: 'كل احتياجاتك في مكان واحد',
            badge: 'وتوصيل سريع',
          ),
          banner('h2', 'من غير كلام'),
        ]);
      }
      return http.Response('[]', 200);
    });
    await tester.pumpWidget(
      app(
        Scaffold(
          body: HomeBanners(
            api: api,
            region: 'التجمع',
            fallbacks: const [fallback],
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.text('كل احتياجاتك في مكان واحد'), findsOneWidget);
    expect(find.text('وتوصيل سريع'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
  });

  // Owner, 18 December 2026: before staff add banners, the built-in cards take turns the same way.
  testWidgets(
    'moves the built-in cards every two seconds when there are no banners',
    (tester) async {
      final api = await logged((request) async {
        if (request.url.path.endsWith('/cart')) {
          return response({
            'regionId': 'r1',
            'version': 0,
            'items': <Object>[],
          });
        }
        return response(<Object>[]);
      });
      await tester.pumpWidget(
        app(
          Scaffold(
            body: HomeBanners(
              api: api,
              region: 'التجمع',
              fallbacks: const [Text('أولى'), Text('تانية'), Text('تالتة')],
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump();
      expect(shown('أولى'), findsOneWidget);
      await steps(tester, const Duration(seconds: 3));
      expect(
        tester.widget<PageView>(find.byType(PageView)).controller!.page,
        1,
      );
      expect(shown('تانية'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
