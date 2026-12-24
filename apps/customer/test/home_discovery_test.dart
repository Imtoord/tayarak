import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
import 'package:tayarak_customer/home_discovery.dart';
import 'package:tayarak_customer/l10n_en.dart';

import 'connected_test.dart' show app, logged, response;

Map<String, Object?> shop(String id, String name, {bool open = true}) => {
  'id': id,
  'regionId': 'r1',
  'label': 'فرع $id',
  'openNow': open,
  'vendor': {'id': 'v$id', 'name': name, 'category': 'GROCERY'},
};
Map<String, Object?> product(String id, String name, int price, String b) => {
  'id': id,
  'branchId': b,
  'name': name,
  'pricePiasters': price,
  'imageId': null,
  'imageUrl': null,
  'thumbUrl': null,
};
Map<String, Object?> homeAnswer({
  bool offers = false,
  List<Object> offerItems = const [],
}) => {
  'categories': [
    {'id': 'k1', 'name': 'مشروبات', 'nameEn': 'Drinks', 'products': 3},
    {'id': 'k2', 'name': 'ألبان', 'nameEn': 'Dairy', 'products': 1},
  ],
  'featured': [shop('b1', 'فرن الحارة')],
  'offers': {'enabled': offers, 'items': offerItems},
};
final offer = {
  'id': 'o1',
  'code': 'HOME-5',
  'kind': 'FIXED_GOODS',
  'amountPiasters': 500,
  'percentBps': null,
  'maxDiscountPiasters': null,
  'minGoodsPiasters': 10000,
  'endsAt': '2030-01-01T00:00:00.000Z',
  'shop': null,
};

/// A synthetic service: one region, two categories, one featured shop.
Future<http.Response> Function(http.Request) service({
  Map<String, Object?>? home,
  List<String>? asked,
  List<String>? puts,
}) => (request) async {
  final path = request.url.path;
  asked?.add('${request.method} $path');
  if (path.endsWith('/cart')) {
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 0,
      'items': <Object>[],
    });
  }
  if (path.endsWith('catalog/home')) {
    expect(request.url.queryParameters['regionId'], 'r1');
    return response(home ?? homeAnswer());
  }
  if (path.endsWith('catalog/categories/k1/products')) {
    return response({
      'category': {'id': 'k1', 'name': 'مشروبات', 'nameEn': 'Drinks'},
      'products': [
        {
          ...product('p1', 'عصير برتقان', 900, 'b2'),
          'branch': shop('b2', 'سوبر ماركت النور'),
        },
        {
          ...product('p2', 'مية معدنية', 500, 'b3'),
          'branch': shop('b3', 'كشك الحاج', open: false),
        },
      ],
    });
  }
  if (path.endsWith('branches/b2/products')) {
    return response([product('p1', 'عصير برتقان', 900, 'b2')]);
  }
  if (request.method == 'PUT' && path.contains('cart/items/')) {
    puts?.add(path);
    expect(jsonDecode(request.body)['qty'], 1);
    return response({
      'id': 'c1',
      'regionId': 'r1',
      'version': 1,
      'items': [
        {
          'productId': 'p1',
          'branchId': 'b2',
          'name': 'عصير برتقان',
          'qty': 1,
          'observedUnitPricePiasters': 900,
          'currentUnitPricePiasters': 900,
          'available': true,
        },
      ],
    });
  }
  return http.Response('[]', 200);
};

Widget home(TayarakApi api, {String? region = 'التجمع'}) => app(
  Scaffold(
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [HomeDiscoveryRows(api: api, region: region)],
    ),
  ),
);

RecentlyViewed memoryList(TayarakApi api, [MemoryRecentStorage? storage]) {
  final list = RecentlyViewed(api, storage: storage ?? MemoryRecentStorage());
  RecentlyViewed.attach(api, list);
  return list;
}

Product item(String id) => Product.fromJson(product(id, 'منتج $id', 100, 'b1'));
Branch branch(String id) => Branch.fromJson(shop(id, 'محل $id'));

void main() {
  testWidgets(
    'shows categories and featured shops, and no offers row while promotions are off',
    (tester) async {
      final api = await logged(service(home: homeAnswer(offerItems: [offer])));
      memoryList(api);
      await tester.pumpWidget(home(api));
      expect(
        find.byKey(const Key('home-rows-loading')),
        findsOneWidget,
        reason: 'a skeleton while loading',
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('home-rows-loading')), findsNothing);
      expect(find.text('تسوّق حسب القسم'), findsOneWidget);
      expect(find.bySemanticsLabel('قسم مشروبات'), findsOneWidget);
      expect(find.bySemanticsLabel('قسم ألبان'), findsOneWidget);
      expect(
        find.bySemanticsLabel(RegExp('^محل مميز: فرن الحارة')),
        findsOneWidget,
      );
      // D12: the service says the row is off, so even items it sent are never shown.
      expect(find.byKey(const Key('home-offers')), findsNothing);
      expect(find.text('أكواد خصم'), findsNothing);
      expect(
        find.byKey(const Key('home-recent')),
        findsNothing,
        reason: 'nothing opened yet',
      );
    },
  );

  testWidgets('shows the offers row only when the service turns it on', (
    tester,
  ) async {
    final api = await logged(
      service(home: homeAnswer(offers: true, offerItems: [offer])),
    );
    memoryList(api);
    await tester.pumpWidget(home(api));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('home-offers')), findsOneWidget);
    expect(find.textContaining(egp(500)), findsOneWidget);
    expect(find.textContaining(egp(10000)), findsOneWidget);
    expect(find.bySemanticsLabel('انسخ الكود HOME-5'), findsOneWidget);
  });

  testWidgets(
    'shows nothing signed out, before a region, or when the service fails',
    (tester) async {
      final asked = <String>[];
      final api = await logged(service(asked: asked));
      memoryList(api);
      await tester.pumpWidget(home(api, region: null));
      await tester.pumpAndSettle();
      expect(find.byType(SectionTitle), findsNothing);
      expect(asked.where((a) => a.contains('catalog/home')), isEmpty);

      final failing = await logged(
        (request) async => request.url.path.endsWith('/cart')
            ? response({
                'id': 'c1',
                'regionId': 'r1',
                'version': 0,
                'items': <Object>[],
              })
            : response({'message': 'down'}, 503),
      );
      memoryList(failing);
      await tester.pumpWidget(home(failing));
      await tester.pumpAndSettle();
      expect(find.byType(SectionTitle), findsNothing);
      expect(tester.takeException(), isNull);

      await api.logout();
      await tester.pumpWidget(home(api));
      await tester.pumpAndSettle();
      expect(find.byType(SectionTitle), findsNothing);
    },
  );

  testWidgets(
    'a category lists products across shops, adds to the cart and remembers what was opened',
    (tester) async {
      final puts = <String>[];
      final api = await logged(service(puts: puts));
      final recent = memoryList(api);
      await tester.pumpWidget(home(api));
      await tester.pumpAndSettle();
      await tester.tap(find.bySemanticsLabel('قسم مشروبات'));
      await tester.pumpAndSettle();
      expect(find.byType(CategoryProductsScreen), findsOneWidget);
      expect(find.text('عصير برتقان'), findsOneWidget);
      expect(find.text('سوبر ماركت النور'), findsOneWidget);
      expect(find.text(egp(900)), findsOneWidget);
      expect(
        find.textContaining('كشك الحاج • مقفول دلوقتي'),
        findsOneWidget,
        reason: 'a shut shop is marked',
      );

      await tester.tap(find.byTooltip('إضافة عصير برتقان للسلة'));
      await tester.pumpAndSettle();
      expect(puts, ['/api/cart/items/p1']);
      // The closed shop's product cannot be added.
      final closedAdd = tester.widget<IconButton>(
        find.ancestor(
          of: find.byTooltip('إضافة مية معدنية للسلة'),
          matching: find.byType(IconButton),
        ),
      );
      expect(closedAdd.onPressed, isNull);

      // Opening a product shows its sheet on its shop's page and remembers it on this phone.
      await tester.tap(find.text('عصير برتقان'));
      await tester.pumpAndSettle();
      expect(find.byType(CustomerProducts), findsOneWidget);
      expect(find.textContaining('من سوبر ماركت النور'), findsWidgets);
      expect(recent.items.map((i) => i.product.id), ['p1']);
      await tester.tapAt(const Offset(10, 10));
      await tester.pumpAndSettle();
      Navigator.of(tester.element(find.byType(CustomerProducts))).pop();
      await tester.pumpAndSettle();
      Navigator.of(tester.element(find.byType(CategoryProductsScreen))).pop();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('home-recent')), findsOneWidget);
      expect(
        find.bySemanticsLabel('عصير برتقان من سوبر ماركت النور'),
        findsOneWidget,
      );
    },
  );

  testWidgets(
    'a product with a size to choose opens its shop instead of going straight into the cart',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final juice = {
        ...product('p1', 'عصير برتقان', 900, 'b2'),
        'optionGroups': [
          {
            'id': 'g1',
            'kind': 'SIZE',
            'name': 'الحجم',
            'minChoices': 1,
            'maxChoices': 1,
            'options': [
              for (final (id, name, price) in [
                ('s', 'صغير', 700),
                ('l', 'كبير', 1200),
              ])
                {
                  'id': id,
                  'name': name,
                  'pricePiasters': price,
                  'isAvailable': true,
                },
            ],
          },
        ],
      };
      final puts = <String>[], usual = service(puts: puts);
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('catalog/categories/k1/products')) {
          return response({
            'category': {'id': 'k1', 'name': 'مشروبات', 'nameEn': 'Drinks'},
            'products': [
              {...juice, 'branch': shop('b2', 'سوبر ماركت النور')},
            ],
          });
        }
        if (path.endsWith('branches/b2/products')) return response([juice]);
        return usual(request);
      });
      addTearDown(api.close);
      memoryList(api);
      await tester.pumpWidget(
        app(
          CategoryProductsScreen(
            api: api,
            category: HomeCategory.fromJson({
              'id': 'k1',
              'name': 'مشروبات',
              'nameEn': 'Drinks',
            }),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byTooltip('إضافة عصير برتقان للسلة'), findsNothing);
      expect(find.text('من ${egp(700)}'), findsOneWidget);
      await tester.tap(find.byTooltip('اختار وضيف عصير برتقان'));
      await tester.pumpAndSettle();
      expect(puts, isEmpty);
      expect(find.byType(CustomerProducts), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(BottomSheet),
          matching: find.text('كبير'),
        ),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a shop kept on the phone says how it is now before anything can be added',
    (tester) async {
      tester.view.physicalSize = const Size(411, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final usual = service(), pages = <String?>[];
      // Fifty other shops come first; the remembered one is on the next page, closed since.
      List<Object> second = [shop('b1', 'فرن الحارة', open: false)];
      final api = await logged((request) async {
        final path = request.url.path;
        if (path.endsWith('catalog/branches')) {
          final cursor = request.url.queryParameters['cursor'];
          pages.add(cursor);
          return response(
            cursor == null
                ? [for (var i = 0; i < 50; i++) shop('x$i', 'محل $i')]
                : second,
          );
        }
        if (path.endsWith('branches/b1/products')) {
          return response([product('p1', 'منتج p1', 900, 'b1')]);
        }
        return usual(request);
      });
      addTearDown(api.close);
      await memoryList(api).add(item('p1'), branch('b1'));
      bool canAdd() => tester
          .widgetList<FilledButton>(
            find.descendant(
              of: find.byType(BottomSheet),
              matching: find.byType(FilledButton),
            ),
          )
          .any((b) => b.onPressed != null);
      Future<void> open() async {
        await tester.pumpWidget(home(api));
        await tester.pumpAndSettle();
        await tester.tap(find.bySemanticsLabel(RegExp('^منتج p1 من')));
        await tester.pumpAndSettle();
      }

      await open();
      expect(pages, [null, 'x49']);
      expect(find.text('مقفول'), findsOneWidget);
      expect(find.text('مفتوح'), findsNothing);
      expect(find.text('المحل مقفول دلوقتي'), findsOneWidget);
      expect(canAdd(), isFalse);

      // It does not deliver to the customer's area any more.
      second = [];
      await tester.pumpWidget(const SizedBox());
      await open();
      expect(find.text('المحل ده مش بيوصّل لمنطقتك دلوقتي.'), findsOneWidget);
      expect(find.text('مفتوح'), findsNothing);
      expect(canAdd(), isFalse);
      await tester.pumpWidget(const SizedBox());
    },
  );

  test('recently viewed keeps the last 10 on the phone, for one account, and clears on sign-out', () async {
    final asked = <String>[];
    final api = await logged(service(asked: asked));
    final storage = MemoryRecentStorage();
    final list = RecentlyViewed(api, storage: storage);
    final before = asked.length;
    for (var i = 0; i < 12; i++) {
      await list.add(item('p$i'), branch('b1'));
    }
    await list.add(item('p5'), branch('b1'));
    expect(list.items.map((i) => i.product.id), [
      'p5',
      'p11',
      'p10',
      'p9',
      'p8',
      'p7',
      'p6',
      'p4',
      'p3',
      'p2',
    ]);
    expect(
      asked,
      hasLength(before),
      reason: 'no request is ever made for the list',
    );

    // A new start reads the same list back from the phone.
    final again = RecentlyViewed(api, storage: storage);
    await again.load();
    expect(again.items.map((i) => i.product.id).first, 'p5');
    expect(again.items, hasLength(10));
    expect(again.items.first.branch.vendorName, 'محل b1');

    // A list left by another account is dropped.
    storage.value = jsonEncode({
      'owner': 'someone-else',
      'items': jsonDecode(storage.value!)['items'],
    });
    final other = RecentlyViewed(api, storage: storage);
    await other.load();
    expect(other.items, isEmpty);
    expect(storage.value, isNull);

    // An unreadable list is dropped too.
    storage.value = 'not json';
    final broken = RecentlyViewed(api, storage: storage);
    await broken.load();
    expect(broken.items, isEmpty);

    await list.add(item('p1'), branch('b1'));
    expect(storage.value, isNotNull);
    await list.clear();
    expect(list.items, isEmpty);
    expect(storage.value, isNull);
  });

  testWidgets('signing out from the account clears the list on the phone', (
    tester,
  ) async {
    final api = await logged(service());
    final storage = MemoryRecentStorage();
    final list = memoryList(api, storage);
    await list.add(item('p1'), branch('b1'));
    expect(storage.value, isNotNull);
    var signedOut = false;
    await tester.pumpWidget(
      app(
        CustomerAccount(
          api: api,
          onSignedOut: () {
            signedOut = true;
            RecentlyViewed.of(api).clear();
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    final out = find.byIcon(Icons.logout);
    await tester.scrollUntilVisible(out, 200);
    await tester.ensureVisible(out);
    await tester.pumpAndSettle();
    await tester.tap(out);
    await tester.pumpAndSettle();
    expect(signedOut, isTrue);
    expect(list.items, isEmpty);
    expect(storage.value, isNull);
  });

  testWidgets(
    'reads in English, with the category names staff gave in English',
    (tester) async {
      addEnglish(customerEnglish);
      appLanguage.value = AppLanguage.en;
      addTearDown(() => appLanguage.value = AppLanguage.ar);
      final api = await logged(
        service(home: homeAnswer(offers: true, offerItems: [offer])),
      );
      memoryList(api);
      await tester.pumpWidget(home(api));
      await tester.pumpAndSettle();
      expect(find.text('Shop by category'), findsOneWidget);
      expect(find.text('Drinks'), findsOneWidget);
      expect(find.text('Featured'), findsWidgets);
      expect(find.text('Discount codes'), findsOneWidget);
      expect(find.textContaining('off products'), findsOneWidget);
    },
  );

  for (final scale in [2.0, 1.0]) {
    testWidgets(
      'the rows and the category page fit and can be used at text size $scale',
      (t) async {
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(360, 780);
        t.view.devicePixelRatio = 1;
        addTearDown(t.view.reset);
        final api = await logged(
          service(home: homeAnswer(offers: true, offerItems: [offer])),
        );
        final recent = memoryList(api);
        await recent.add(
          Product.fromJson(
            product('p1', 'عصير برتقان طازة من غير سكر', 900, 'b2'),
          ),
          Branch.fromJson(shop('b2', 'سوبر ماركت النور الكبير')),
        );
        Widget wrap(Widget child) => MaterialApp(
          theme: tayarakTheme(),
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: child,
        );
        await t.pumpWidget(
          wrap(
            Scaffold(
              body: ListView(
                padding: const EdgeInsets.all(16),
                children: [HomeDiscoveryRows(api: api, region: 'التجمع')],
              ),
            ),
          ),
        );
        await t.pumpAndSettle();
        expect(find.byKey(const Key('home-recent')), findsOneWidget);
        await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(t, meetsGuideline(androidTapTargetGuideline));
        expect(t.takeException(), isNull);

        await t.pumpWidget(
          wrap(
            CategoryProductsScreen(
              api: api,
              category: HomeCategory.fromJson({
                'id': 'k1',
                'name': 'مشروبات',
                'nameEn': 'Drinks',
              }),
            ),
          ),
        );
        await t.pumpAndSettle();
        await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(t, meetsGuideline(androidTapTargetGuideline));
        expect(t.takeException(), isNull);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      },
    );
  }
}
