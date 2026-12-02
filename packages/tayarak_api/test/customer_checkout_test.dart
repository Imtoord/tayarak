import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

String utc() => DateTime.fromMillisecondsSinceEpoch(
  DateTime.now().millisecondsSinceEpoch,
  isUtc: true,
).toIso8601String();
Json clone(Json value) => jsonDecode(jsonEncode(value)) as Json;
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
    'expiresAt': quote.expiresAt.toIso8601String(),
    'currency': 'EGP',
    'isMock': true,
    'productsTotalPiasters': quote.goodsPiasters,
    'deliveryFeePiasters': 1100,
    'grandTotalPiasters': quote.totalPiasters,
  },
  'branches': [
    for (var i = 0; i < quote.vendors; i++)
      {
        'branchId': 'b-$i',
        'branchLabel': 'محل ${i + 1}',
        'vendorName': 'تاجر ${i + 1}',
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
SandboxCheckoutCommand commandOf(SandboxCheckoutReview review) =>
    SandboxCheckoutCommand(review, {
      for (final b in review.branches) b.id: CheckoutFundingMode.riderCod,
    });
Json receiptOf(SandboxCheckoutCommand command) => {
  'id': 'order-1',
  'status': 'PENDING_CONFIRMATION',
  'version': 0,
  'regionId': 'region-1',
  'isSandbox': true,
  'currency': 'EGP',
  'productsTotalPiasters': command.review.quote.goodsPiasters,
  'sandboxOrderCreated': true,
  'realCheckoutEnabled': false,
  'providerRequestSent': false,
  'verifiedFunds': false,
  'finalCheckoutAvailable': false,
  'reviewVersion': 'SANDBOX_CHECKOUT_REVIEW_V1',
  'termsVersion': 'SANDBOX_GOODS_V1',
  'deliveryQuote': {
    'id': command.review.quote.id,
    'vehicleType': 'MOTORCYCLE',
    'currency': 'EGP',
    'productsTotalPiasters': command.review.quote.goodsPiasters,
    'deliveryFeePiasters': 1100,
    'grandTotalPiasters': command.review.quote.totalPiasters,
  },
  'vendorOrders': [
    for (var i = 0; i < command.review.branches.length; i++)
      {
        'id': 'vendor-$i',
        'branchId': command.review.branches[i].id,
        'status': 'PENDING',
        'version': 0,
        'itemTotalPiasters': command.review.branches[i].goodsPiasters,
        'items': [],
      },
  ],
  'fundingConsents': [
    for (var i = 0; i < command.review.branches.length; i++)
      {
        'intentId': 'intent-$i',
        'vendorOrderId': 'vendor-$i',
        'branchId': command.review.branches[i].id,
        'mode': (command.body['branches'] as List)[i]['mode'],
        'rail': (command.body['branches'] as List)[i]['rail'],
        'goodsPiasters': command.review.branches[i].goodsPiasters,
        'acceptedAt': utc(),
      },
  ],
};
http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  test('checkout review binds exact server quote, branch sum, four parties and arbitrary merchant count', () {
    for (final n in [1, 4, 30]) {
      final q = quoteOf(n),
          view = SandboxCheckoutReview.fromJson(reviewOf(q), q);
      expect(view.branches.length, n);
      expect(view.modes, CheckoutFundingMode.values);
      expect(() => view.branches.clear(), throwsUnsupportedError);
    }
    final q = quoteOf(), base = reviewOf(q);
    for (final change in <void Function(Json)>[
      (v) => v['isSandbox'] = false,
      (v) => v['sandboxCheckoutEnabled'] = false,
      (v) => v['realCheckoutEnabled'] = true,
      (v) => v['providerRequestSent'] = true,
      (v) => v['verifiedFunds'] = true,
      (v) => v['termsVersion'] = 'OTHER',
      (v) => v['reviewVersion'] = 'OTHER',
      (v) => v['cartVersion'] = -1,
      (v) => v['quote']['id'] = 'other',
      (v) => v['quote']['currency'] = 'USD',
      (v) => v['quote']['grandTotalPiasters'] = 1,
      (v) => v['quote']['vehicleType'] = 'CAR',
      (v) => v['quote']['expiresAt'] = '2026-01-01T00:00:00.000Z',
      (v) => v['branches'].removeLast(),
      (v) => v['branches'][1]['branchId'] = 'b-0',
      (v) => v['branches'][0]['goodsPiasters'] = 101.0,
      (v) => v['branches'][0]['goodsPiasters'] = 1,
      (v) => v['options'][0]['customerGoodsPayee'] = 'PLATFORM',
      (v) => v['options'][0]['rail'] = 'REAL_BANK',
      (v) => v['options'].removeLast(),
      (v) => v['options'][1] = v['options'][0],
      (v) => v['destinationLabel'] = '\u0000private',
    ]) {
      final value = clone(base);
      change(value);
      expect(
        () => SandboxCheckoutReview.fromJson(value, q),
        throwsA(isA<ApiException>()),
      );
    }
  });
  test('one consent command freezes all branch modes/rails and expected goods without prices or destination overrides', () {
    final q = quoteOf(), view = SandboxCheckoutReview.fromJson(reviewOf(q), q);
    final choices = {
      'b-0': CheckoutFundingMode.riderCod,
      'b-1': CheckoutFundingMode.customerDirect,
    };
    final command = SandboxCheckoutCommand(view, choices);
    choices['b-1'] = CheckoutFundingMode.platformRider;
    expect((command.body['branches'] as List)[1], {
      'branchId': 'b-1',
      'mode': 'CUSTOMER_DIRECT',
      'rail': 'SANDBOX_MANUAL',
      'expectedGoodsPiasters': 201,
    });
    expect(command.body.keys.toSet(), {
      'cartVersion',
      'quoteId',
      'reviewVersion',
      'termsVersion',
      'consent',
      'branches',
    });
    expect(command.body['consent'], true);
    expect(() => command.body['consent'] = false, throwsUnsupportedError);
    expect(
      () => (command.body['branches'] as List).clear(),
      throwsUnsupportedError,
    );
    expect(
      () => (command.body['branches'] as List)[0]['mode'] = 'OTHER',
      throwsUnsupportedError,
    );
    expect(
      () => SandboxCheckoutCommand(view, {'b-0': CheckoutFundingMode.riderCod}),
      throwsA(isA<ApiException>()),
    );
    final expired = quoteOf(2, true);
    expect(
      () =>
          commandOf(SandboxCheckoutReview.fromJson(reviewOf(expired), expired)),
      throwsA(isA<ApiException>()),
    );
  });
  test('receipt requires every selected consent, exact vendor link/money and strict disabled-real markers', () {
    final q = quoteOf(),
        command = commandOf(SandboxCheckoutReview.fromJson(reviewOf(q), q)),
        base = receiptOf(command);
    expect(SandboxCheckoutReceipt.fromJson(base, command).totalPiasters, 1402);
    for (final change in <void Function(Json)>[
      (v) => v['verifiedFunds'] = true,
      (v) => v['providerRequestSent'] = true,
      (v) => v['isSandbox'] = false,
      (v) => v['realCheckoutEnabled'] = true,
      (v) => v['sandboxOrderCreated'] = false,
      (v) => v['finalCheckoutAvailable'] = true,
      (v) => v['currency'] = 'USD',
      (v) => v['productsTotalPiasters'] = 1,
      (v) => v['deliveryQuote']['grandTotalPiasters'] = 1,
      (v) => v['fundingConsents'].removeLast(),
      (v) => v['fundingConsents'][1]['branchId'] = 'b-0',
      (v) => v['fundingConsents'][1]['intentId'] = 'intent-0',
      (v) => v['fundingConsents'][0]['vendorOrderId'] = 'vendor-1',
      (v) => v['fundingConsents'][0]['mode'] = 'CUSTOMER_DIRECT',
      (v) => v['fundingConsents'][0]['rail'] = 'REAL_BANK',
      (v) => v['fundingConsents'][0]['goodsPiasters'] = 1,
      (v) => v['fundingConsents'][0]['acceptedAt'] = '2026-01-01',
      (v) => v['vendorOrders'][1]['id'] = 'vendor-0',
      (v) => v['vendorOrders'][0]['itemTotalPiasters'] = 1,
    ]) {
      final value = clone(base);
      change(value);
      expect(
        () => SandboxCheckoutReceipt.fromJson(value, command),
        throwsA(isA<ApiException>()),
      );
    }
  });
  test('API review is authenticated and a503 retry uses exact frozen body/key without automatic duplication', () async {
    final q = quoteOf(),
        view = SandboxCheckoutReview.fromJson(reviewOf(q), q),
        command = commandOf(view);
    final posts = <http.Request>[];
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
        if (r.method == 'GET') {
          expect(r.url.queryParameters, {'quoteId': q.id});
          return reply(reviewOf(q));
        }
        posts.add(r);
        return posts.length == 1 ? reply({}, 503) : reply(receiptOf(command));
      }),
    );
    addTearDown(api.close);
    await api.login(
      '+19950000000000',
      'synthetic password',
      requiredRole: 'CUSTOMER',
    );
    expect((await api.sandboxCheckoutReview(q)).branches.length, 2);
    await expectLater(
      api.sandboxCheckout(command),
      throwsA(isA<ApiException>().having((e) => e.status, 'status', 503)),
    );
    expect(posts.length, 1);
    expect((await api.sandboxCheckout(command)).id, 'order-1');
    expect(posts[0].body, posts[1].body);
    expect(posts[0].headers['Idempotency-Key'], command.key);
    expect(posts[1].headers['Idempotency-Key'], command.key);
  });
  test('capability defaults old servers to no test-order action and rejects ambiguous or impossible hints', () {
    final base = <String, dynamic>{
      'isSandbox': true,
      'checkoutEnabled': false,
      'providerMode': 'SYNTHETIC_ONLY',
      'quoteEnabled': true,
      'cartVersion': 1,
      'configuredVehicles': ['MOTORCYCLE'],
    };
    expect(
      SandboxQuoteCapabilities.fromJson(base).sandboxCheckoutEnabled,
      false,
    );
    expect(
      SandboxQuoteCapabilities.fromJson({
        ...base,
        'sandboxCheckoutEnabled': true,
      }).sandboxCheckoutEnabled,
      true,
    );
    expect(
      () => SandboxQuoteCapabilities.fromJson({
        ...base,
        'sandboxCheckoutEnabled': 'true',
      }),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => SandboxQuoteCapabilities.fromJson({
        ...base,
        'quoteEnabled': false,
        'sandboxCheckoutEnabled': true,
      }),
      throwsA(isA<ApiException>()),
    );
  });
}
