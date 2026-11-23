import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/customer_funding_screen.dart';

http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Json snapshot(bool consent) => {
  'isSandbox': true,
  'termsVersion': 'SANDBOX_GOODS_V1',
  'snapshot': {'goodsPiasters': 125050, 'orderVersion': 3, 'currency': 'EGP'},
  'merchant': {
    'id': 'branch-1',
    'label': 'فرع تجريبي',
    'vendorName': 'محل الاختبار',
  },
  'options': [
    {
      'mode': 'CUSTOMER_DIRECT',
      'rail': 'SANDBOX_MANUAL',
      'customerGoodsPayee': 'MERCHANT',
      'merchantInitialPayer': 'CUSTOMER',
    },
  ],
  'intent': consent
      ? {
          'id': 'intent-1',
          'currency': 'EGP',
          'mode': 'CUSTOMER_DIRECT',
          'consent': {'rail': 'SANDBOX_MANUAL'},
        }
      : null,
};
Future<void> login(TayarakApi api) => api.login(
  '+19950000000000',
  'synthetic password only',
  requiredRole: 'CUSTOMER',
);
Widget screen(TayarakApi api) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: CustomerFundingScreen(api: api, vendorOrderId: 'vendor-1'),
);
http.Response? auth(http.Request r) {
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
      'displayName': 'تجريبي',
      'role': 'CUSTOMER',
    });
  }
  return null;
}

void main() {
  testWidgets('confirmed synthetic claim is labelled and cannot be withdrawn', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((r) async {
        final a = auth(r);
        if (a != null) return a;
        expect(r.method, 'GET');
        if (r.url.path.endsWith('funding-arrangement')) {
          return reply(snapshot(true));
        }
        return reply({
          'items': [
            {
              'id': 'claim-confirmed',
              'flow': 'CUSTOMER_TO_MERCHANT',
              'amountPiasters': 125050,
              'state': 'CONFIRMED',
              'version': 2,
              'canWithdraw': false,
              'verifiedFunds': true,
              'createdAtCairo': 'تجريبي',
            },
          ],
          'nextBefore': null,
          'isSandbox': true,
        });
      }),
    );
    addTearDown(api.close);
    await login(api);
    await tester.pumpWidget(screen(api));
    await tester.pumpAndSettle();
    expect(find.text('مؤكدة تجريبيًا • مش دفع حقيقي'), findsOneWidget);
    expect(find.textContaining('سحب المطالبة •'), findsNothing);
  });

  test('EGP input stays exact for Arabic/Persian digits, bounds and invalid fractions', () {
    expect(parseFundingEgp('١٢٫٥٠'), 1250);
    expect(parseFundingEgp('۱۲.۵۰'), 1250);
    expect(parseFundingEgp('0.01'), 1);
    expect(parseFundingEgp('21474836.47'), 2147483647);
    for (final value in [
      '21474836.48',
      '1.005',
      '-1',
      'NaN',
      '1,000',
      '1e3',
      '',
    ]) {
      expect(() => parseFundingEgp(value), throwsA(isA<ApiException>()));
    }
  });
  testWidgets(
    'explicit consent, uncertain retry, exact claim amount and withdrawal never verify money',
    (tester) async {
      tester.view.physicalSize = const Size(360, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var consent = false, posted = false, withdrawn = false;
      var attempts = 0;
      String? key, body;
      Json? claim;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          if (r.url.path.endsWith('funding-arrangement')) {
            if (r.method == 'GET') {
              return reply(snapshot(consent));
            }
            final data = jsonDecode(r.body) as Json;
            expect(data['expectedGoodsPiasters'], 125050);
            expect(data['expectedOrderVersion'], 3);
            expect(data['consent'], true);
            attempts++;
            if (attempts == 1) {
              key = r.headers['Idempotency-Key'];
              expect(key, matches(RegExp(r'^[A-Za-z0-9_-]{8,128}$')));
              body = r.body;
              throw http.ClientException('synthetic transport uncertainty');
            }
            expect(r.headers['Idempotency-Key'], key);
            expect(r.body, body);
            consent = true;
            return reply({'isSandbox': true, 'verifiedFunds': false}, 201);
          }
          if (r.url.path.endsWith('/review')) {
            final data = jsonDecode(r.body) as Json;
            expect(data, {'state': 'WITHDRAWN', 'expectedVersion': 1});
            withdrawn = true;
            return reply({'verifiedFunds': false}, 201);
          }
          if (r.method == 'POST') {
            claim = jsonDecode(r.body) as Json;
            expect(claim!['flow'], 'CUSTOMER_TO_MERCHANT');
            expect(claim!['amountPiasters'], 1250);
            expect(claim!['evidenceToken'], startsWith('sandbox_'));
            posted = true;
            return reply({'verifiedFunds': false}, 201);
          }
          return reply({
            'items': posted
                ? [
                    {
                      'id': 'claim-1',
                      'canWithdraw': !withdrawn,
                      'flow': 'CUSTOMER_TO_MERCHANT',
                      'amountPiasters': 1250,
                      'createdAtCairo': '٢٢ نوفمبر • ١:٣٠ ص',
                      'state': withdrawn ? 'WITHDRAWN' : 'SUBMITTED',
                      'version': withdrawn ? 2 : 1,
                    },
                  ]
                : [],
            'nextBefore': null,
          });
        }),
      );
      await login(api);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      final consentButton = find.widgetWithText(
        FilledButton,
        'تسجيل موافقة التمويل',
      );
      expect(tester.widget<FilledButton>(consentButton).onPressed, isNull);
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.ensureVisible(consentButton);
      await tester.tap(consentButton);
      await tester.pumpAndSettle();
      expect(attempts, 1);
      expect(find.textContaining('محل الاختبار'), findsNothing);
      await tester.tap(find.text('إعادة تأكيد نفس الإجراء'));
      await tester.pumpAndSettle();
      expect(attempts, 2);
      await tester.ensureVisible(find.byType(TextField));
      await tester.enterText(find.byType(TextField), '1.005');
      await tester.tap(find.text('تسجيل مطالبة غير متحققة'));
      await tester.pumpAndSettle();
      expect(posted, false);
      expect(find.byType(TextField), findsOneWidget);
      await tester.enterText(find.byType(TextField), '١٢٫٥٠');
      await tester.tap(find.text('تسجيل مطالبة غير متحققة'));
      await tester.pumpAndSettle();
      expect(posted, true);
      final withdraw = find.text('سحب المطالبة • مش استرداد');
      await tester.ensureVisible(withdraw);
      await tester.tap(withdraw);
      await tester.pumpAndSettle();
      expect(withdrawn, true);
      expect(find.text('مسحوبة'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets(
    'authorization loss clears the previously visible merchant and financial claims',
    (tester) async {
      var revoked = false;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          if (revoked) {
            return reply({}, 403);
          }
          if (r.url.path.endsWith('funding-arrangement')) {
            return reply(snapshot(true));
          }
          return reply({
            'items': [
              {
                'id': 'claim-private',
                'canWithdraw': true,
                'flow': 'CUSTOMER_TO_MERCHANT',
                'amountPiasters': 100,
                'createdAtCairo': 'توقيت القاهرة التجريبي',
                'state': 'SUBMITTED',
                'version': 1,
              },
            ],
            'nextBefore': null,
          });
        }),
      );
      await login(api);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      expect(find.textContaining('محل الاختبار'), findsOneWidget);
      revoked = true;
      await tester.tap(find.text('تحديث التمويل والمطالبات'));
      await tester.pumpAndSettle();
      expect(find.textContaining('محل الاختبار'), findsNothing);
      expect(find.byType(TextField), findsNothing);
      expect(find.text('سحب المطالبة • مش استرداد'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets(
    'rejects non-sandbox snapshots before displaying merchant amounts',
    (tester) async {
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          return reply({...snapshot(false), 'isSandbox': false});
        }),
      );
      await login(api);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      expect(find.textContaining('محل الاختبار'), findsNothing);
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.text('شاشة تمويل تجريبية فقط.'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets('rejects foreign currency without displaying it as EGP', (
    tester,
  ) async {
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((r) async {
        final a = auth(r);
        if (a != null) {
          return a;
        }
        return reply({
          ...snapshot(false),
          'snapshot': {
            'goodsPiasters': 125050,
            'orderVersion': 3,
            'currency': 'USD',
          },
        });
      }),
    );
    await login(api);
    await tester.pumpWidget(screen(api));
    await tester.pumpAndSettle();
    expect(find.textContaining('محل الاختبار'), findsNothing);
    expect(find.text('عملة التمويل غير مدعومة.'), findsOneWidget);
    expect(find.byType(CheckboxListTile), findsNothing);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });
}
