// The cart page of three cards (owner, 31 December 2026): «طلبك», «التوصيل» and «الحساب», a sheet behind each row, and
// what the page says while it waits. Every state in Arabic and English, checked for direction, layout, tap targets
// and contrast, and on a 320 px phone at twice the text size. Synthetic data only.
// Pictures with --dart-define=CAPTURE_DIR=<folder>.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/checkout_parts.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/cart_ui.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_addresses.dart';
import 'package:tayarak_customer/l10n_en.dart';

import 'connected_test.dart' show logged, response;
import 'tour.dart';

String _day(int ahead) =>
    cairoClock(serviceNow())
        .add(Duration(days: ahead))
        .toIso8601String()
        .substring(0, 10);

/// The services behind the cart page, for a region where real orders are open.
class Shops {
  Shops({this.two = true, this.addresses = 3});
  final bool two;
  int addresses;
  bool scheduled = true;
  int fee = 2100, version = 7;

  /// The first price has almost run out when it arrives.
  bool shortPrice = false;

  /// The price waits here before it answers.
  Completer<void>? priceGate;
  final removed = <String>[], vehicles = <String>[], orders = <Map>[];

  /// Counts by product; the koshary comes from its own shop.
  final qty = <String, int>{'koshary': 2, 'rice': 1, 'tea': 1};
  static const _names = {
    'koshary': 'كشري كبير',
    'rice': 'أرز مصري 1 كيلو',
    'tea': 'شاي ناعم 250 جرام',
  };
  static const _prices = {'koshary': 4000, 'rice': 3500, 'tea': 5800};
  static const _places = [
    ('البيت', 'ديروط، شارع الجمهورية، عمارة 1'),
    ('الشغل', 'ديروط، شارع المحطة، عمارة 12، الدور التاني'),
    ('بيت ماما', 'ديروط، شارع المدارس، عمارة 4'),
  ];

  Map<String, dynamic> cart() => {
    'id': 'cart',
    'regionId': 'r1',
    'version': version,
    'productsTotalPiasters': qty.entries.fold<int>(
      0,
      (sum, e) => sum + e.value * _prices[e.key]!,
    ),
    'items': [
      for (final e in qty.entries)
        {
          'productId': e.key,
          'branchId': two && e.key != 'koshary' ? 'b2' : 'b1',
          'branchLabel': 'الفرع الرئيسي',
          'vendorName': two && e.key != 'koshary'
              ? 'ماركت النور'
              : 'كشري العربي',
          'name': _names[e.key],
          'qty': e.value,
          'observedUnitPricePiasters': _prices[e.key],
          'currentUnitPricePiasters': _prices[e.key],
          'available': true,
          'priceChanged': false,
        },
    ],
  };

  Future<http.Response> call(http.Request request) async {
    final path = request.url.path, parts = request.url.pathSegments;
    if (path.endsWith('customer/addresses')) {
      return response({
        'items': [
          for (final (i, (label, details)) in _places.take(addresses).indexed)
            if (!removed.contains('a$i'))
              {
                'id': 'a$i',
                'label': label,
                'details': details,
                'version': 0,
                'latitude': 27.18,
                'longitude': 31.18,
              },
        ],
      });
    }
    if (path.contains('customer/addresses/') && request.method == 'DELETE') {
      removed.add(parts.last);
      return response({'removed': true});
    }
    if (path.contains('customer/addresses/')) return response({'used': true});
    if (path.endsWith('cart/slots')) {
      return response({
        'enabled': scheduled,
        if (scheduled)
          'slots': [
            for (var ahead = 0; ahead < 3; ahead++)
              for (var hour = 12; hour < 18; hour++)
                {
                  'startsAt': '${_day(ahead)}T$hour:00:00.000Z',
                  'day': _day(ahead),
                  'from': '$hour:00',
                  'to': '${hour + 1}:00',
                  'available': hour != 13,
                },
          ],
      });
    }
    if (path.endsWith('/quotes')) {
      vehicles.add((jsonDecode(request.body) as Map)['vehicleType'] as String);
      await priceGate?.future;
      final soon = shortPrice && vehicles.length == 1;
      return response({
        'id': 'q${vehicles.length}',
        'isMock': false,
        'currency': 'EGP',
        'productsTotalPiasters': cart()['productsTotalPiasters'],
        'deliveryFeePiasters': soon ? 2100 : fee,
        'expiresAt': DateTime.now()
            .add(Duration(seconds: soon ? 5 : 300))
            .toUtc()
            .toIso8601String(),
      }, 201);
    }
    if (path.endsWith('live/orders')) {
      orders.add(jsonDecode(request.body) as Map);
      return response({'message': 'x'}, 500);
    }
    if (path.endsWith('/status')) {
      return response({
        'liveCashOnDelivery': true,
        'shopPickup': true,
        'promotionCodes': true,
        'vehicles': ['MOTORCYCLE', 'CAR', 'BICYCLE'],
        'onlineVehicles': ['MOTORCYCLE', 'CAR'],
      });
    }
    if (request.method == 'PUT') {
      final n = (jsonDecode(request.body) as Map)['qty'] as int;
      n == 0 ? qty.remove(parts.last) : qty[parts.last] = n;
      version++;
    }
    return response(cart());
  }
}

/// The cart with what is behind it, on a phone tall enough for the whole page unless [size] says otherwise.
Future<TayarakApi> open(
  WidgetTester t,
  Shops shops, {
  Size size = const Size(390, 1180),
  AppLanguage language = AppLanguage.ar,
  double scale = 1,
  bool settle = true,
}) async {
  await loadRealFonts(t);
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final api = await logged(shops.call);
  addTearDown(api.close);
  await t.pumpWidget(
    tourApp(
      Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: TextButton(
              onPressed: () => Navigator.push<void>(
                context,
                MaterialPageRoute(builder: (_) => CustomerCart(api: api)),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
      language: language,
      scale: scale,
    ),
  );
  await t.tap(find.text('open'));
  if (settle) await t.pumpAndSettle();
  return api;
}

/// Taps [what], after scrolling to it where the phone is small: a part of the page that was never seen is not built.
Future<void> press(WidgetTester t, Finder what) async {
  if (what.evaluate().isEmpty) {
    await t.scrollUntilVisible(
      what,
      150,
      scrollable: find.byType(Scrollable).last,
    );
  }
  await t.ensureVisible(what);
  await t.pumpAndSettle();
  await t.tap(what);
  await t.pumpAndSettle();
}

/// The row that asks [label].
Finder row(String label) => find.widgetWithText(DecisionRow, label);
String? answer(WidgetTester t, String label) =>
    t.widget<DecisionRow>(row(label)).value;
String? line(WidgetTester t, String label) =>
    t.widget<BillLine>(find.widgetWithText(BillLine, label)).amount;
final button = find.descendant(
  of: find.byType(BottomBar),
  matching: find.byType(FilledButton),
);

/// The states of the page, and how each is reached.
final states =
    <String, (Shops Function(), Future<void> Function(WidgetTester)?)>{
      'page': (Shops.new, null),
      'pickup': (
        () => Shops(two: false),
        (t) => press(t, find.text(tr('هستلم بنفسي'))),
      ),
      'no-address': (() => Shops(addresses: 0), null),
      'address': (Shops.new, (t) => press(t, row(tr('هنوصّل فين')))),
      'time': (
        Shops.new,
        (t) async {
          await press(t, row(tr('هيوصل إمتى')));
          await press(t, find.text(tr('حدد ميعاد')));
          await press(t, find.byKey(ValueKey('day:${_day(1)}')));
          await press(t, find.byKey(ValueKey('slot:${_day(1)}T14:00:00.000Z')));
        },
      ),
      'vehicle': (Shops.new, (t) => press(t, row(tr('هنوصّل بإيه')))),
      'missing': (
        Shops.new,
        (t) => press(t, row(tr('لو منتج ناقص عند المحل'))),
      ),
      'code': (Shops.new, (t) => press(t, find.text(tr('اكتب الكود')))),
      'moved': (
        () => Shops()
          ..shortPrice = true
          ..fee = 2400,
        (t) => press(t, button),
      ),
    };

void main() {
  addEnglish(customerEnglish);
  tearDown(() => appLanguage.value = AppLanguage.ar);

  for (final MapEntry(key: name, value: (shops, reach)) in states.entries) {
    for (final language in AppLanguage.values) {
      testWidgets('cart-$name-${language.name}: layout, targets, contrast', (
        t,
      ) async {
        final handle = t.ensureSemantics();
        await open(t, shops(), language: language);
        if (reach != null) await reach(t);
        await checkScreen(t, 'cart-$name-${language.name}');
        await t.pumpWidget(const SizedBox());
        handle.dispose();
      });
    }
    for (final (width, scale) in [(320.0, 1.0), (320.0, 2.0)]) {
      testWidgets('cart-$name fits $width px at text size $scale', (t) async {
        await open(t, shops(), size: Size(width, 640), scale: scale);
        if (reach != null) await reach(t);
        if (find.byType(CheckoutSheet).evaluate().isEmpty) {
          expect(button.hitTestable(), findsOneWidget);
        }
        final list = find.byType(Scrollable).last;
        for (var i = 0; i < 8; i++) {
          await t.drag(list, const Offset(0, -350), warnIfMissed: false);
          await t.pump();
          expect(t.takeException(), isNull, reason: '$name after $i');
        }
        await t.pumpWidget(const SizedBox());
      });
    }
  }

  testWidgets('cart-price: the page keeps its shape while the price comes', (
    t,
  ) async {
    final shops = Shops()..priceGate = Completer<void>();
    await open(t, shops, settle: false);
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(line(t, 'المنتجات'), egpShort(17300));
    expect(line(t, 'التوصيل'), isNull, reason: 'its place waits');
    expect(find.byType(WaitBar), findsNWidgets(2));
    expect(find.text('بنحسب سعر التوصيل…'), findsOneWidget);
    expect(t.widget<FilledButton>(button).onPressed, isNull);
    final before = t.getRect(find.byType(ReceiptCard));
    shops.priceGate!.complete();
    await t.pumpAndSettle();
    expect(line(t, 'التوصيل'), egpShort(2100));
    expect(line(t, 'هتدفع عند الاستلام'), egpShort(19400));
    expect(t.getRect(find.byType(ReceiptCard)), before, reason: 'no jump');
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'the header counts pieces and shops, and pulling down reads again',
    (t) async {
      final shops = Shops();
      await open(t, shops);
      expect(find.text('4 قطع من محلين'), findsOneWidget);
      expect(find.byIcon(Icons.refresh), findsNothing);
      shops
        ..qty.remove('tea')
        ..version += 1;
      await t.fling(find.byType(PageBody), const Offset(0, 400), 1200);
      await t.pumpAndSettle();
      expect(find.text('3 قطع من محلين'), findsOneWidget);
      expect(find.text('شاي ناعم 250 جرام'), findsNothing);
      // The same without the gesture, for a screen reader.
      shops
        ..qty.remove('rice')
        ..version += 1;
      final page = find.byWidgetPredicate(
        (w) => w is Semantics && w.properties.customSemanticsActions != null,
      );
      t
          .widget<Semantics>(page)
          .properties
          .customSemanticsActions![const CustomSemanticsAction(
        label: 'تحديث السلة',
      )]!();
      await t.pumpAndSettle();
      expect(find.text('قطعتين من محل واحد'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets('an address is edited, removed and added from its sheet', (
    t,
  ) async {
    final shops = Shops();
    await open(t, shops);
    expect(answer(t, 'هنوصّل فين'), 'البيت');
    await press(t, row('هنوصّل فين'));
    await press(t, find.text('الشغل'));
    expect(answer(t, 'هنوصّل فين'), 'الشغل');
    expect(shops.vehicles, hasLength(2), reason: 'priced for this address');

    // The pencil opens the form, and only there the address can be removed.
    await press(t, row('هنوصّل فين'));
    expect(find.text('امسح العنوان'), findsNothing);
    await press(t, find.byTooltip('تعديل الشغل'));
    expect(find.byType(AddressForm), findsOneWidget);
    await press(t, find.text('امسح العنوان'));
    await press(t, find.text('رجوع'));
    expect(find.byType(AddressForm), findsOneWidget, reason: 'not agreed');
    await press(t, find.text('امسح العنوان'));
    await press(t, find.widgetWithText(FilledButton, 'امسح العنوان'));
    expect(shops.removed, ['a1']);
    expect(find.byType(AddressForm), findsNothing);
    expect(answer(t, 'هنوصّل فين'), 'البيت');

    await press(t, row('هنوصّل فين'));
    expect(find.text('الشغل'), findsNothing);
    await press(t, find.text('ضيف عنوان جديد'));
    expect(find.byType(AddressForm), findsOneWidget);
    expect(find.text('امسح العنوان'), findsNothing, reason: 'nothing saved');
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'a count that changes shows its goods at once, and the bill waits for the price',
    (t) async {
      final shops = Shops();
      await open(t, shops);
      await t.tap(find.byTooltip('زيادة كشري كبير'));
      await t.pump();
      expect(line(t, 'المنتجات'), egpShort(21300));
      expect(line(t, 'التوصيل'), isNull);
      expect(t.widget<FilledButton>(button).onPressed, isNull);
      await t.pumpAndSettle();
      expect(line(t, 'هتدفع عند الاستلام'), egpShort(23400));
      expect(t.widget<FilledButton>(button).onPressed, isNotNull);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the count stands beside a name, and under it where it is narrow',
    (t) async {
      await open(t, Shops());
      final name = find.text('كشري كبير'),
          count = find.byType(QtyStepper).first;
      expect(t.getRect(count).right, lessThan(t.getRect(name).left));
      await t.pumpWidget(const SizedBox());
      await open(t, Shops(), size: const Size(320, 900), scale: 2);
      expect(
        t.getRect(count).top,
        greaterThanOrEqualTo(t.getRect(name).bottom),
      );
      await t.pumpWidget(const SizedBox());
    },
  );
}
