import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/rider_funding_screen.dart';

http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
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
    return reply({'id': 'rider-1', 'displayName': 'تجريبي', 'role': 'RIDER'});
  }
  return null;
}

Json row([String mode = 'RIDER_COD']) => {
  'id': 'plan-1',
  'vendorOrderId': 'vendor-1',
  'mode': mode,
  'expectedPiasters': 10000,
  'currency': 'EGP',
  'branchLabel': 'فرع مقبول',
  'merchantName': 'محل المندوب',
  'isSandbox': true,
};
Json page(List<Json> rows) => {
  'items': rows,
  'nextBefore': null,
  'isSandbox': true,
  'paymentInstructions': false,
};
Future<void> login(TayarakApi api) => api.login(
  '+19950000000000',
  'synthetic password only',
  requiredRole: 'RIDER',
);
Widget screen(TayarakApi api) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: RiderFundingScreen(api: api),
);
void main() {
  testWidgets(
    'rider payee acknowledgement requires consent and retries the exact uncertain command',
    (tester) async {
      tester.view.physicalSize = const Size(390, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var attempts = 0;
      String? key, body;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          if (r.url.path.endsWith('/rider/arrangements')) {
            return reply(page([row()]));
          }
          if (r.method == 'POST') {
            expect(r.url.path.endsWith('/acknowledgement'), true);
            expect(jsonDecode(r.body), {
              'expectedVersion': 1,
              'amountPiasters': 1250,
              'acknowledge': true,
            });
            attempts++;
            if (attempts == 1) {
              key = r.headers['Idempotency-Key'];
              expect(key, matches(RegExp(r'^[A-Za-z0-9_-]{8,128}$')));
              body = r.body;
              throw http.ClientException('synthetic uncertain acknowledgement');
            }
            expect(r.headers['Idempotency-Key'], key);
            expect(r.body, body);
            return reply({
              'acknowledgedByPayee': true,
              'verifiedFunds': false,
            }, 201);
          }
          return reply({
            'items': [
              {
                'id': 'repayment-1',
                'flow': 'CUSTOMER_TO_RIDER',
                'amountPiasters': 1250,
                'state': 'SUBMITTED',
                'version': 1,
                'canAcknowledge': true,
                'canWithdraw': false,
                'createdAtCairo': 'تجريبي',
              },
            ],
            'nextBefore': null,
          });
        }),
      );
      addTearDown(api.close);
      await login(api);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('عرض المطالبات المصرح بيها'));
      await tester.pumpAndSettle();
      final button = find.widgetWithText(
        OutlinedButton,
        'تسجيل إقرار استلام تجريبي',
      );
      expect(tester.widget<OutlinedButton>(button).onPressed, isNull);
      await tester.ensureVisible(find.byType(CheckboxListTile));
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(attempts, 1);
      expect(find.textContaining('محل المندوب'), findsNothing);
      await tester.tap(find.text('إعادة تأكيد نفس الإجراء'));
      await tester.pumpAndSettle();
      expect(attempts, 2);
    },
  );

  testWidgets(
    'rider retries exact cash-claim command and can withdraw only the server-authorized claim',
    (tester) async {
      tester.view.physicalSize = const Size(360, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var attempts = 0, withdrawn = false;
      String? key, body;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          if (r.url.path.endsWith('/rider/arrangements')) {
            return reply(page([row()]));
          }
          if (r.url.path.endsWith('/review')) {
            expect(jsonDecode(r.body), {
              'state': 'WITHDRAWN',
              'expectedVersion': 1,
            });
            withdrawn = true;
            return reply({'verifiedFunds': false}, 201);
          }
          if (r.method == 'POST') {
            final value = jsonDecode(r.body) as Json;
            expect(value['flow'], 'RIDER_TO_MERCHANT');
            expect(value['amountPiasters'], 1250);
            attempts++;
            if (attempts == 1) {
              key = r.headers['Idempotency-Key'];
              expect(key, matches(RegExp(r'^[A-Za-z0-9_-]{8,128}$')));
              body = r.body;
              throw http.ClientException('synthetic uncertainty');
            }
            expect(r.headers['Idempotency-Key'], key);
            expect(r.body, body);
            return reply({'verifiedFunds': false}, 201);
          }
          return reply({
            'items': [
              {
                'id': 'customer-claim',
                'flow': 'CUSTOMER_TO_RIDER',
                'amountPiasters': 50,
                'state': 'SUBMITTED',
                'version': 1,
                'canWithdraw': false,
                'createdAtCairo': 'توقيت القاهرة',
              },
              if (attempts > 1)
                {
                  'id': 'my-claim',
                  'flow': 'RIDER_TO_MERCHANT',
                  'amountPiasters': 1250,
                  'state': withdrawn ? 'WITHDRAWN' : 'SUBMITTED',
                  'version': withdrawn ? 2 : 1,
                  'canWithdraw': !withdrawn,
                  'createdAtCairo': 'توقيت القاهرة',
                },
            ],
            'nextBefore': null,
          });
        }),
      );
      await login(api);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('عرض المطالبات المصرح بيها'));
      await tester.pumpAndSettle();
      expect(find.text('سحب مطالبتي • مش استرداد'), findsNothing);
      await tester.ensureVisible(find.byType(TextField));
      await tester.enterText(find.byType(TextField), '١٢٫٥٠');
      await tester.ensureVisible(find.text('تسجيل مطالبة دفعت للمحل'));
      await tester.tap(find.text('تسجيل مطالبة دفعت للمحل'));
      await tester.pumpAndSettle();
      expect(attempts, 1);
      expect(find.textContaining('محل المندوب'), findsNothing);
      await tester.tap(find.text('إعادة تأكيد نفس الإجراء'));
      await tester.pumpAndSettle();
      expect(attempts, 2);
      await tester.ensureVisible(find.text('عرض المطالبات المصرح بيها'));
      await tester.tap(find.text('عرض المطالبات المصرح بيها'));
      await tester.pumpAndSettle();
      final withdraw = find.text('سحب مطالبتي • مش استرداد');
      expect(withdraw, findsOneWidget);
      await tester.ensureVisible(withdraw);
      await tester.tap(withdraw);
      await tester.pumpAndSettle();
      expect(withdrawn, true);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets(
    'direct-funded plans offer no rider advance and accepted-work loss clears private metadata',
    (tester) async {
      var revoked = false;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          if (r.url.path.endsWith('/rider/arrangements')) {
            return reply(page(revoked ? [] : [row('CUSTOMER_DIRECT')]));
          }
          return reply({'items': [], 'nextBefore': null});
        }),
      );
      await login(api);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('عرض المطالبات المصرح بيها'));
      await tester.pumpAndSettle();
      expect(find.text('تسجيل مطالبة دفعت للمحل'), findsNothing);
      expect(find.byType(TextField), findsNothing);
      revoked = true;
      await tester.ensureVisible(find.text('تحديث مهام البضاعة'));
      await tester.tap(find.text('تحديث مهام البضاعة'));
      await tester.pumpAndSettle();
      expect(find.textContaining('محل المندوب'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets(
    'rider view refuses non-sandbox or payment-instruction payloads',
    (tester) async {
      for (final patch in [
        {'isSandbox': false},
        {'paymentInstructions': true},
      ]) {
        final api = TayarakApi(
          base: Uri.parse('https://synthetic.example/api/'),
          transport: MockClient((r) async {
            final a = auth(r);
            if (a != null) {
              return a;
            }
            return reply({
              ...page([row()]),
              ...patch,
            });
          }),
        );
        await login(api);
        await tester.pumpWidget(screen(api));
        await tester.pumpAndSettle();
        expect(find.textContaining('محل المندوب'), findsNothing);
        expect(find.text('عرض تجريبي فقط، مش تعليمات دفع.'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
        api.close();
      }
    },
  );
}
