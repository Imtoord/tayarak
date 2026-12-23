import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/customer_checkout_review.dart';

String utc() => DateTime.fromMillisecondsSinceEpoch(
  DateTime.now().millisecondsSinceEpoch,
  isUtc: true,
).toIso8601String();
http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
SandboxCustomerQuote quoteOf([int count = 2, bool expired = false]) {
  final goods = List.generate(
    count,
    (i) => 101 + i * 100,
  ).fold<int>(0, (a, b) => a + b);
  return SandboxCustomerQuote.fromJson(
    {
      'id': 'quote-1',
      'isSandbox': true,
      'isMock': true,
      'checkoutEnabled': false,
      'finalCheckoutAvailable': false,
      'currency': 'EGP',
      'vehicleType': 'MOTORCYCLE',
      'vendorCount': count,
      'productsTotalPiasters': goods,
      'deliveryFeePiasters': 1100,
      'grandTotalPiasters': goods + 1100,
      'routeMeters': 5000,
      'routeSeconds': 600,
      'expiresAt': expired
          ? '2026-01-01T00:00:00.000Z'
          : DateTime.fromMillisecondsSinceEpoch(
              DateTime.now().millisecondsSinceEpoch + 3600000,
              isUtc: true,
            ).toIso8601String(),
    },
    SandboxQuoteCommand(
      cartVersion: 4,
      vehicle: QuoteVehicle.motorcycle,
      destination: SyntheticQuoteDestination.first,
      goodsPiasters: goods,
      vendorCount: count,
    ),
  );
}

Json reviewOf(SandboxCustomerQuote quote) => {
  'isSandbox': true,
  'sandboxCheckoutEnabled': true,
  'realCheckoutEnabled': false,
  'providerRequestSent': false,
  'verifiedFunds': false,
  'reviewVersion': 'SANDBOX_CHECKOUT_REVIEW_V1',
  'termsVersion': 'SANDBOX_GOODS_V1',
  'cartVersion': 4,
  'destinationLabel': 'نقطة مصطنعة فقط',
  'quote': {
    'id': quote.id,
    'vehicleType': 'MOTORCYCLE',
    'currency': 'EGP',
    'isMock': true,
    'expiresAt': quote.expiresAt.toIso8601String(),
    'productsTotalPiasters': quote.goodsPiasters,
    'deliveryFeePiasters': 1100,
    'grandTotalPiasters': quote.totalPiasters,
  },
  'branches': [
    for (var i = 0; i < quote.vendors; i++)
      {
        'branchId': 'b-$i',
        'branchLabel': 'محل مصطنع ${i + 1}',
        'vendorName': 'تاجر مصطنع ${i + 1}',
        'goodsPiasters': 101 + i * 100,
      },
  ],
  'options': [
    {
      'mode': 'RIDER_COD',
      'rail': 'CASH_ON_DELIVERY',
      'customerGoodsPayee': 'RIDER',
      'merchantInitialPayer': 'RIDER',
      'riderReimbursedBy': 'CUSTOMER',
      'platformGoodsCustody': false,
    },
    {
      'mode': 'CUSTOMER_DIRECT',
      'rail': 'SANDBOX_MANUAL',
      'customerGoodsPayee': 'MERCHANT',
      'merchantInitialPayer': 'CUSTOMER',
      'riderReimbursedBy': null,
      'platformGoodsCustody': false,
    },
    {
      'mode': 'PLATFORM_MERCHANT',
      'rail': 'SANDBOX_PSP',
      'customerGoodsPayee': 'PLATFORM',
      'merchantInitialPayer': 'PLATFORM',
      'riderReimbursedBy': null,
      'platformGoodsCustody': true,
    },
    {
      'mode': 'PLATFORM_RIDER',
      'rail': 'SANDBOX_PSP',
      'customerGoodsPayee': 'PLATFORM',
      'merchantInitialPayer': 'RIDER',
      'riderReimbursedBy': 'PLATFORM',
      'platformGoodsCustody': true,
    },
  ],
};
Json receiptOf(Json command, SandboxCustomerQuote quote) => {
  'id': 'order-1',
  'status': 'PENDING_CONFIRMATION',
  'version': 0,
  'regionId': 'region-1',
  'isSandbox': true,
  'currency': 'EGP',
  'productsTotalPiasters': quote.goodsPiasters,
  'sandboxOrderCreated': true,
  'realCheckoutEnabled': false,
  'providerRequestSent': false,
  'verifiedFunds': false,
  'finalCheckoutAvailable': false,
  'reviewVersion': 'SANDBOX_CHECKOUT_REVIEW_V1',
  'termsVersion': 'SANDBOX_GOODS_V1',
  'deliveryQuote': {
    'id': quote.id,
    'vehicleType': 'MOTORCYCLE',
    'currency': 'EGP',
    'productsTotalPiasters': quote.goodsPiasters,
    'deliveryFeePiasters': 1100,
    'grandTotalPiasters': quote.totalPiasters,
  },
  'vendorOrders': [
    for (var i = 0; i < quote.vendors; i++)
      {
        'id': 'vendor-$i',
        'branchId': 'b-$i',
        'status': 'PENDING',
        'version': 0,
        'itemTotalPiasters': 101 + i * 100,
        'items': [],
      },
  ],
  'fundingConsents': [
    for (var i = 0; i < quote.vendors; i++)
      {
        'intentId': 'intent-$i',
        'vendorOrderId': 'vendor-$i',
        'branchId': 'b-$i',
        'mode': (command['branches'] as List)[i]['mode'],
        'rail': (command['branches'] as List)[i]['rail'],
        'goodsPiasters': 101 + i * 100,
        'acceptedAt': utc(),
      },
  ],
};
Future<TayarakApi> apiFor(
  SandboxCustomerQuote quote,
  Future<http.Response> Function(http.Request) handler,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      if (r.url.path.endsWith('login')) {
        return reply({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (r.url.path.endsWith('me')) {
        return reply({
          'id': 'customer-1',
          'displayName': 'مصطنع',
          'role': 'CUSTOMER',
        });
      }
      if (r.url.path.endsWith('logout')) return reply({});
      if (r.method == 'GET') {
        expect(r.url.queryParameters, {'quoteId': quote.id});
        return reply(reviewOf(quote));
      }
      return handler(r);
    }),
  );
  await api.login(
    '+19950000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget screen(TayarakApi api, SandboxCustomerQuote quote, {double scale = 1}) =>
    MaterialApp(
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: CustomerCheckoutReview(api: api, quote: quote),
    );
Future<void> open(
  WidgetTester t,
  TayarakApi api,
  SandboxCustomerQuote quote, {
  Size size = const Size(390, 1800),
  double scale = 1,
}) async {
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(screen(api, quote, scale: scale));
  await t.pumpAndSettle();
}

/// The page's own list: the promotion code field holds a scrollable of its own.
Finder get page => find
    .descendant(of: find.byType(ListView), matching: find.byType(Scrollable))
    .first;

Future<void> agree(WidgetTester t) async {
  await t.scrollUntilVisible(
    find.byType(CheckboxListTile),
    300,
    maxScrolls: 100,
    scrollable: page,
  );
  await t.ensureVisible(find.byType(CheckboxListTile));
  await t.pumpAndSettle();
  await t.tap(find.byType(CheckboxListTile));
  await t.pumpAndSettle();
}

Future<void> submit(WidgetTester t) async {
  await agree(t);
  await t.scrollUntilVisible(
    find.text('تأكيد الطلب التجريبي'),
    180,
    scrollable: page,
  );
  await t.tap(find.text('تأكيد الطلب التجريبي'));
  await t.pumpAndSettle();
}

void main() {
  testWidgets(
    'RTL server totals require explicit all-branch consent, create only a labelled test order and keep real purchase off',
    (t) async {
      final quote = quoteOf(), posts = <http.Request>[];
      final api = await apiFor(quote, (r) async {
        posts.add(r);
        return reply(receiptOf(jsonDecode(r.body) as Json, quote), 201);
      });
      addTearDown(api.close);
      await open(t, api, quote);
      expect(
        Directionality.of(t.element(find.text('هتدفع لكل محل إزاي؟'))),
        TextDirection.rtl,
      );
      expect(posts, isEmpty);
      expect(
        t
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'تأكيد الطلب التجريبي'),
            )
            .onPressed,
        isNull,
      );
      expect(find.textContaining('14.02'), findsOneWidget);
      await submit(t);
      expect(posts.length, 1);
      final body = jsonDecode(posts.single.body) as Json;
      expect(body['consent'], true);
      expect((body['branches'] as List).length, 2);
      expect(
        body['substitutionPreference'],
        'CONTACT_ME',
        reason: 'asking first is the default',
      );
      expect(find.text('طلبك وصل للمحلات'), findsOneWidget);
      expect(find.textContaining('من غير فلوس حقيقية'), findsOneWidget);
      expect(find.text('تأكيد الطلب التجريبي'), findsNothing);
      expect(
        t
            .widget<FilledButton>(
              find.widgetWithText(
                FilledButton,
                'الطلب والدفع الحقيقي لسه مقفولين',
              ),
            )
            .onPressed,
        isNull,
      );
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'a promotion code shows its discount on its own line and is sent with the order',
    (t) async {
      final quote = quoteOf(), orders = <Json>[];
      final api = await apiFor(quote, (r) async {
        final body = jsonDecode(r.body) as Json;
        if (r.url.path.endsWith('promotion-preview')) {
          expect(body, {'code': 'save-5', 'quoteId': quote.id});
          return reply({
            'code': 'SAVE-5',
            'eligible': true,
            'reason': null,
            'goodsDiscountPiasters': 0,
            'deliveryDiscountPiasters': 500,
            'discountPiasters': 500,
            'deliveryNeedsQuote': false,
            'realOrdersEnabled': false,
          }, 201);
        }
        orders.add(body);
        return reply({
          ...receiptOf(body, quote),
          'promotion': {
            'code': 'SAVE-5',
            'kind': 'DELIVERY_FEE',
            'goodsDiscountPiasters': 0,
            'deliveryDiscountPiasters': 500,
            'discountPiasters': 500,
            'payablePiasters': quote.totalPiasters - 500,
            'rounding': 'FLOOR',
          },
        }, 201);
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await t.ensureVisible(find.text('كود الخصم'));
      await t.enterText(find.byType(TextField), 'save-5');
      await t.tap(find.text('تطبيق'));
      await t.pumpAndSettle();
      expect(find.byKey(const ValueKey('promotion-discount')), findsOneWidget);
      expect(find.textContaining('خصم الكود SAVE-5'), findsOneWidget);
      expect(
        find.byWidgetPredicate(
          (w) => w is KvRow && w.label == 'التوصيل' && w.value == egp(1100),
        ),
        findsOneWidget,
        reason: 'the fee line itself is unchanged',
      );
      expect(
        find.textContaining('9.02'),
        findsOneWidget,
        reason: 'total less the discount',
      );
      await submit(t);
      expect(orders.single['promotionCode'], 'SAVE-5');
      expect(find.text('طلبك وصل للمحلات'), findsOneWidget);
      expect(find.textContaining('9.02'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'the missing-item choice clears consent and is sent with the order',
    (t) async {
      final quote = quoteOf(), posts = <Json>[];
      final api = await apiFor(quote, (r) async {
        final body = jsonDecode(r.body) as Json;
        posts.add(body);
        return reply(receiptOf(body, quote), 201);
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await agree(t);
      final choice = find.text('شيل الناقص من الطلب');
      await t.ensureVisible(choice);
      await t.tap(choice);
      await t.pumpAndSettle();
      expect(
        t.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value,
        isFalse,
      );
      await submit(t);
      expect(posts.single['substitutionPreference'], 'REMOVE_MISSING');
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'changing a branch funding direction clears consent and sends its exact expected goods and rail',
    (t) async {
      final quote = quoteOf(), posts = <Json>[];
      final api = await apiFor(quote, (r) async {
        final body = jsonDecode(r.body) as Json;
        posts.add(body);
        return reply(receiptOf(body, quote), 201);
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await agree(t);
      final dropdown = find.byType(TayarakSelect<CheckoutFundingMode>).first;
      await t.ensureVisible(dropdown);
      await t.tap(dropdown);
      await t.pumpAndSettle();
      await t.tap(find.text('العميل يدفع للمحل مباشرة').last);
      await t.pumpAndSettle();
      expect(find.text('دفع مباشر للمحل').hitTestable(), findsOneWidget);
      expect(
        t.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value,
        isFalse,
      );
      await submit(t);
      expect(posts.length, 1);
      expect((posts.single['branches'] as List).first, {
        'branchId': 'b-0',
        'mode': 'CUSTOMER_DIRECT',
        'rail': 'SANDBOX_MANUAL',
        'expectedGoodsPiasters': 101,
      });
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'unknown transport then503 preserves one exact frozen command, hides amounts and never retries automatically',
    (t) async {
      final quote = quoteOf(), posts = <http.Request>[];
      final api = await apiFor(quote, (r) async {
        posts.add(r);
        if (posts.length == 1) {
          throw http.ClientException('synthetic disconnect');
        }
        if (posts.length == 2) return reply({}, 503);
        return reply(receiptOf(jsonDecode(r.body) as Json, quote), 201);
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await submit(t);
      expect(posts.length, 1);
      expect(find.textContaining('14.02'), findsNothing);
      expect(find.text('محل مصطنع 1'), findsNothing);
      expect(
        t
            .widget<DiscButton>(find.widgetWithIcon(DiscButton, Icons.refresh))
            .onPressed,
        isNull,
      );
      await t.tap(find.text('أكّد نفس الطلب تاني'));
      await t.pumpAndSettle();
      expect(posts.length, 2);
      expect(find.text('أكّد نفس الطلب تاني'), findsOneWidget);
      await t.tap(find.text('أكّد نفس الطلب تاني'));
      await t.pumpAndSettle();
      expect(posts.length, 3);
      expect(posts.map((r) => r.body).toSet().length, 1);
      expect(posts.map((r) => r.headers['Idempotency-Key']).toSet().length, 1);
      expect(find.text('طلبك وصل للمحلات'), findsOneWidget);
      expect(find.text('أكّد نفس الطلب تاني'), findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'malformed successful receipt stays uncertain and a definitive409 clears the command and private view',
    (t) async {
      final quote = quoteOf();
      var posts = 0;
      final api = await apiFor(quote, (r) async {
        posts++;
        if (posts == 1) {
          return reply({
            ...receiptOf(jsonDecode(r.body) as Json, quote),
            'verifiedFunds': true,
          }, 201);
        }
        return reply({}, 409);
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await submit(t);
      expect(find.text('طلبك وصل للمحلات'), findsNothing);
      expect(find.text('أكّد نفس الطلب تاني'), findsOneWidget);
      await t.tap(find.text('أكّد نفس الطلب تاني'));
      await t.pumpAndSettle();
      expect(posts, 2);
      expect(find.text('أكّد نفس الطلب تاني'), findsNothing);
      expect(find.textContaining('14.02'), findsNothing);
      expect(
        t
            .widget<DiscButton>(find.widgetWithIcon(DiscButton, Icons.refresh))
            .onPressed,
        isNotNull,
      );
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'same-account new login cannot revive an in-flight private checkout receipt',
    (t) async {
      final quote = quoteOf(), waiting = Completer<http.Response>();
      Json? body;
      final api = await apiFor(quote, (r) async {
        body = jsonDecode(r.body) as Json;
        return waiting.future;
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await agree(t);
      await t.tap(find.text('تأكيد الطلب التجريبي'));
      await t.pump();
      await api.login(
        '+19950000000000',
        'synthetic password',
        requiredRole: 'CUSTOMER',
      );
      waiting.complete(reply(receiptOf(body!, quote), 201));
      await t.pumpAndSettle();
      expect(find.textContaining('الجلسة اتغيّرت'), findsOneWidget);
      expect(find.textContaining('14.02'), findsNothing);
      expect(find.text('طلبك وصل للمحلات'), findsNothing);
      expect(find.text('أكّد نفس الطلب تاني'), findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'disposal during commit ignores its response and never calls setState after disposal',
    (t) async {
      final quote = quoteOf(), waiting = Completer<http.Response>();
      Json? body;
      final api = await apiFor(quote, (r) async {
        body = jsonDecode(r.body) as Json;
        return waiting.future;
      });
      addTearDown(api.close);
      await open(t, api, quote);
      await agree(t);
      await t.tap(find.text('تأكيد الطلب التجريبي'));
      await t.pump();
      await t.pumpWidget(const SizedBox());
      waiting.complete(reply(receiptOf(body!, quote), 201));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
      expect(find.text('طلبك وصل للمحلات'), findsNothing);
    },
  );
  testWidgets(
    'replacing API and quote during a pending write cannot publish its old receipt into a new review',
    (t) async {
      final oldQuote = quoteOf(),
          newQuote = quoteOf(3),
          waiting = Completer<http.Response>();
      Json? oldBody;
      final oldApi = await apiFor(oldQuote, (r) async {
        oldBody = jsonDecode(r.body) as Json;
        return waiting.future;
      });
      var newPosts = 0;
      final newApi = await apiFor(newQuote, (r) async {
        newPosts++;
        return reply({});
      });
      addTearDown(oldApi.close);
      addTearDown(newApi.close);
      await open(t, oldApi, oldQuote);
      await agree(t);
      await t.tap(find.text('تأكيد الطلب التجريبي'));
      await t.pump();
      await t.pumpWidget(screen(newApi, newQuote));
      await t.pumpAndSettle();
      waiting.complete(reply(receiptOf(oldBody!, oldQuote), 201));
      await t.pumpAndSettle();
      expect(find.textContaining('17.03'), findsOneWidget);
      expect(find.textContaining('14.02'), findsNothing);
      expect(find.text('طلبك وصل للمحلات'), findsNothing);
      expect(newPosts, 0);
      // The new screen starts at the top; the consent box is built only once scrolled to.
      await t.scrollUntilVisible(
        find.byType(CheckboxListTile),
        300,
        maxScrolls: 100,
        scrollable: page,
      );
      expect(
        t.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value,
        isFalse,
      );
      await t.pumpWidget(const SizedBox());
      expect(t.takeException(), isNull);
    },
  );
  testWidgets(
    'expired quote disables new consent and creation while preserving real-purchase closure',
    (t) async {
      final quote = quoteOf(2, true);
      var posts = 0;
      final api = await apiFor(quote, (r) async {
        posts++;
        return reply({});
      });
      addTearDown(api.close);
      await open(t, api, quote);
      expect(find.textContaining('انتهت صلاحية السعر'), findsOneWidget);
      expect(
        t.widget<CheckboxListTile>(find.byType(CheckboxListTile)).onChanged,
        isNull,
      );
      expect(
        t
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, 'تأكيد الطلب التجريبي'),
            )
            .onPressed,
        isNull,
      );
      expect(posts, 0);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    '320px large Arabic text supports all30 branches and sends all consents without overflow',
    (t) async {
      final quote = quoteOf(30);
      Json? body;
      final api = await apiFor(quote, (r) async {
        body = jsonDecode(r.body) as Json;
        return reply(receiptOf(body!, quote), 201);
      });
      addTearDown(api.close);
      await open(t, api, quote, size: const Size(320, 640), scale: 1.8);
      await submit(t);
      expect((body!['branches'] as List).length, 30);
      expect(find.text('طلبك وصل للمحلات'), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );
}
