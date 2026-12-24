import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/customer_addresses.dart';
import 'package:tayarak_customer/customer_quote_preview.dart';
import 'package:tayarak_customer/customer_search.dart';

import 'connected_test.dart' show app, logged;
import 'customer_quote_preview_test.dart' show apiFor, quote, reply;

Json address(String id, String label) => {
  'id': id,
  'label': label,
  'details': 'شارع تجريبي 5',
  'latitude': 27.01,
  'longitude': 31.01,
  'version': 2,
};

Future<void> show(WidgetTester t, Widget screen) async {
  t.view.physicalSize = const Size(390, 2200);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  await t.pumpWidget(
    MaterialApp(
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: screen,
    ),
  );
  await t.pumpAndSettle();
}

void main() {
  testWidgets('a lost answer never saves the same address twice', (t) async {
    final rows = <Json>[], keys = <String>[], sent = <Json>[];
    final api = await apiFor((r) async {
      if (r.method == 'DELETE') {
        rows.clear();
        return reply({'removed': true});
      }
      if (r.method == 'GET') return reply({'items': rows});
      keys.add(r.headers['Idempotency-Key']!);
      sent.add(jsonDecode(r.body) as Json);
      if (keys.length == 1) return reply({}, 500);
      rows.add(address('a1', 'البيت'));
      return reply({'id': 'a1', 'version': 0}, 201);
    }, preview: false);
    await show(t, CustomerAddresses(api: api));
    await t.tap(find.text('ضيف عنوان'));
    await t.pumpAndSettle();
    await t.tap(find.text('حفظ العنوان'));
    await t.pumpAndSettle();
    expect(find.text('الخانة دي مطلوبة'), findsNWidgets(2));
    await t.enterText(find.byType(TextFormField).first, ' البيت ');
    await t.enterText(find.byType(TextFormField).last, 'شارع تجريبي 5');
    await t.tap(find.text('نقطة تجريبية ب'));
    for (var i = 0; i < 2; i++) {
      await t.tap(find.text('حفظ العنوان'));
      await t.pumpAndSettle();
    }
    expect(keys.toSet(), hasLength(1));
    expect(sent.last, {
      'label': 'البيت',
      'details': 'شارع تجريبي 5',
      'latitude': 27.01,
      'longitude': 31.01,
    });
    expect(find.text('البيت'), findsOneWidget);
    await t.tap(find.byTooltip('مسح البيت'));
    await t.pumpAndSettle();
    await t.tap(find.text('امسح العنوان'));
    await t.pumpAndSettle();
    expect(find.text('لسه مفيش عناوين'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('the save button stays over the keyboard', (t) async {
    final api = await apiFor(
      (r) async => reply({'items': <Json>[]}),
      preview: false,
    );
    await show(t, AddressForm(api: api));
    t.view.physicalSize = const Size(360, 640);
    t.view.viewInsets = const FakeViewPadding(bottom: 280);
    await t.showKeyboard(find.byType(TextFormField).last);
    await t.pumpAndSettle();
    final save = t.getRect(find.widgetWithText(FilledButton, 'حفظ العنوان'));
    final words = t.getRect(find.byType(TextFormField).last);
    expect(save.bottom, lessThanOrEqualTo(640 - 280));
    expect(words.top, greaterThan(kToolbarHeight));
    expect(words.top, lessThan(save.top));
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'outside the demo an address is saved only at a point the customer chose',
    (t) async {
      final sent = <(String, Json)>[];
      final api = await apiFor((r) async {
        if (r.method == 'GET') return reply({'items': <Json>[]});
        sent.add((r.method, jsonDecode(r.body) as Json));
        return reply({'id': 'a1', 'version': 3}, 201);
      }, preview: false);
      await show(t, AddressForm(api: api, samplePoints: false));
      expect(find.byType(ChoiceChip), findsNothing);
      expect(find.textContaining('تجريبية'), findsNothing);
      await t.enterText(find.byType(TextFormField).first, 'البيت');
      await t.enterText(find.byType(TextFormField).last, 'شارع الجمهورية');
      await t.tap(find.text('حفظ العنوان'));
      await t.pumpAndSettle();
      expect(sent, isEmpty);
      expect(
        find.text(
          'قبل ما تحفظ، حدد المكان: دوس على الخريطة أو استخدم مكانك دلوقتي.',
        ),
        findsOneWidget,
      );

      // A saved address keeps its own point, even one the demo also uses.
      final point = SyntheticQuoteDestination.second;
      await t.pumpWidget(const SizedBox());
      await show(
        t,
        AddressForm(
          api: api,
          samplePoints: false,
          current: CustomerAddress.fromJson({
            ...address('a1', 'البيت'),
            'latitude': point.latitude,
            'longitude': point.longitude,
          }),
        ),
      );
      await t.enterText(find.byType(TextFormField).last, 'شارع الجيش');
      await t.tap(find.text('حفظ العنوان'));
      await t.pumpAndSettle();
      expect(sent.single.$1, 'PATCH');
      expect(sent.single.$2['details'], 'شارع الجيش');
      expect(
        (sent.single.$2['latitude'], sent.single.$2['longitude']),
        (point.latitude, point.longitude),
      );
      await t.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'checkout uses the chosen address and asks again after a change',
    (t) async {
      Json? sent;
      final api = await apiFor((r) async {
        sent = jsonDecode(r.body) as Json;
        return reply(quote());
      }, addresses: [address('a1', 'الشغل'), address('a2', 'البيت')]);
      await show(t, CustomerQuotePreview(api: api));
      expect(find.text('نقطة تجريبية أ'), findsNothing);
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.tap(find.text('البيت'));
      await t.pumpAndSettle();
      expect(
        t.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value,
        false,
      );
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.tap(find.text('احسب سعر التوصيل'));
      await t.pumpAndSettle();
      expect(sent!['destinationText'], 'البيت • شارع تجريبي 5');
      expect(sent!['destinationLat'], 27.01);
      await t.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'search sends the open-now and cheapest filters, and a suggestion fills the box',
    (t) async {
      final searched = <Map<String, String>>[];
      final api = await apiFor((r) async {
        if (r.url.path.endsWith('catalog/suggest')) {
          return reply({
            'suggestions': ['عيش بلدي', 'عيش فينو'],
          });
        }
        searched.add(r.url.queryParameters);
        return reply({'shops': [], 'products': []});
      });
      await show(t, CustomerSearch(api: api));
      await t.enterText(find.byType(TextField), 'عيش');
      await t.pump(const Duration(milliseconds: 400));
      await t.pumpAndSettle();
      expect(searched.last['openNow'], isNull);
      await t.tap(find.text('مفتوح دلوقتي'));
      await t.pumpAndSettle();
      expect(searched.last['openNow'], 'true');
      await t.tap(find.text('الأرخص الأول'));
      await t.pumpAndSettle();
      expect(searched.last['sort'], 'price');
      await t.tap(find.text('عيش فينو'));
      await t.pumpAndSettle();
      expect(searched.last['q'], 'عيش فينو');
      expect(find.widgetWithText(TextField, 'عيش فينو'), findsOneWidget);
    },
  );

  testWidgets('search waits for typing to stop and ignores a late answer', (
    t,
  ) async {
    final asked = <String>[], slow = Completer<http.Response>();
    Json hit(String name) => {
      'shops': <Json>[],
      'products': [
        {
          'id': 'p-$name',
          'name': name,
          'pricePiasters': 1250,
          'imageId': null,
          'branch': {
            'id': 'b1',
            'label': 'الفرع',
            'vendor': {'name': 'مخبز', 'category': 'BAKERY'},
          },
        },
      ],
    };
    final api = await apiFor((r) async {
      if (r.url.path.endsWith('catalog/suggest')) {
        return reply({'suggestions': <String>[]});
      }
      final words = r.url.queryParameters['q']!;
      expect(r.url.queryParameters['regionId'], 'region-1');
      asked.add(words);
      if (words == 'عي') return slow.future;
      return reply(
        words == 'مفيش' ? {'shops': [], 'products': []} : hit('عيش بلدي'),
      );
    });
    await show(t, CustomerSearch(api: api));
    await t.enterText(find.byType(TextField), 'ع');
    await t.pump(const Duration(milliseconds: 400));
    expect(asked, isEmpty);
    await t.enterText(find.byType(TextField), 'عي');
    await t.pump(const Duration(milliseconds: 400));
    await t.enterText(find.byType(TextField), 'عيش');
    await t.pump(const Duration(milliseconds: 400));
    await t.pumpAndSettle();
    expect(asked, ['عي', 'عيش']);
    expect(find.text('عيش بلدي'), findsOneWidget);
    slow.complete(reply(hit('نتيجة قديمة')));
    await t.pumpAndSettle();
    expect(find.text('نتيجة قديمة'), findsNothing);
    expect(find.text('عيش بلدي'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'مفيش');
    await t.pump(const Duration(milliseconds: 400));
    await t.pumpAndSettle();
    expect(find.text('مالقيناش حاجة بالاسم ده'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('words typed before the area is known are searched once it is', (
    t,
  ) async {
    final area = Completer<http.Response>(), asked = <String>[];
    final api = await logged((r) async {
      if (r.url.path.endsWith('/cart')) return area.future;
      if (r.url.path.endsWith('catalog/search')) {
        asked.add(
          '${r.url.queryParameters['regionId']}:${r.url.queryParameters['q']}',
        );
        return reply({'shops': <Json>[], 'products': <Json>[]});
      }
      return reply({'suggestions': <String>[]});
    });
    addTearDown(api.close);
    await t.pumpWidget(app(CustomerSearch(api: api)));
    await t.pump();
    await t.enterText(find.byType(TextField), 'عيش');
    await t.pump(const Duration(milliseconds: 400));
    expect(asked, isEmpty);
    area.complete(
      reply({'id': 'c1', 'regionId': 'r1', 'version': 0, 'items': <Json>[]}),
    );
    await t.pumpAndSettle();
    expect(asked, ['r1:عيش']);
    expect(find.text('مالقيناش حاجة بالاسم ده'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'a shut shop says when it opens, and nothing can be added from it',
    (t) async {
      final today = DateTime.now(),
          opens = DateTime(today.year, today.month, today.day + 1, 10),
          time = '10:00';
      Json shop(String id, String name, {bool? open}) => {
        'id': id,
        'label': name,
        'vendor': {'name': name, 'category': 'BAKERY'},
        'openNow': ?open,
        if (open == false) 'nextOpensAt': opens.toUtc().toIso8601String(),
      };
      final api = await apiFor((r) async {
        if (r.url.path.endsWith('catalog/search')) {
          return reply({
            'shops': [
              shop('b1', 'مخبز مقفول', open: false),
              shop('b2', 'مخبز فاتح', open: true),
            ],
            'products': <Json>[],
          });
        }
        if (r.url.path.endsWith('branches/b1/products')) {
          return reply([
            {
              'id': 'p1',
              'branchId': 'b1',
              'name': 'عيش',
              'pricePiasters': 500,
              'imageId': null,
            },
          ]);
        }
        return reply({}, 404);
      });
      await show(t, CustomerSearch(api: api));
      await t.enterText(find.byType(TextField), 'مخبز');
      await t.pump(const Duration(milliseconds: 400));
      await t.pumpAndSettle();
      expect(find.text('مقفول دلوقتي – بيفتح بكرة $time'), findsOneWidget);
      expect(
        find.textContaining('مقفول دلوقتي'),
        findsOneWidget,
        reason: 'the open shop says nothing',
      );
      await t.tap(find.text('مخبز مقفول'));
      await t.pumpAndSettle();
      expect(find.text('مقفول دلوقتي – بيفتح بكرة $time'), findsOneWidget);
      final add = find.widgetWithIcon(IconButton, Icons.add);
      expect(add, findsOneWidget);
      expect(t.widget<IconButton>(add).onPressed, isNull);
      await t.tap(find.text('عيش'));
      await t.pumpAndSettle();
      expect(find.text('المحل مقفول دلوقتي'), findsOneWidget);
      expect(
        find.ancestor(
          of: find.text('المحل مقفول دلوقتي'),
          matching: find.byType(FilledButton),
        ),
        findsOneWidget,
      );
      await t.pumpWidget(const SizedBox());
      api.close();
    },
  );
  test('opening time reads as today, tomorrow or a weekday', () {
    final now = DateTime(2026, 12, 6, 12);
    expect(
      opensText(DateTime(2026, 12, 6, 18, 5), now),
      'بيفتح النهاردة 18:05',
    );
    expect(opensText(DateTime(2026, 12, 7, 10), now), 'بيفتح بكرة 10:00');
    expect(opensText(DateTime(2026, 12, 11, 9), now), 'بيفتح الجمعة 09:00');
    expect(
      Branch.fromJson(shopJson()).closedLine(),
      isNull,
      reason: 'an old server says nothing',
    );
  });
}

Json shopJson() => {
  'id': 'b',
  'label': 'ف',
  'vendor': {'name': 'م', 'category': 'BAKERY'},
};
