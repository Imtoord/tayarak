import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/beneficiary_receipts_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

const time = '2026-11-22T06:00:00.000Z';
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
    return reply({
      'id': 'rider-1',
      'displayName': 'مندوب تجريبي',
      'role': 'RIDER',
    });
  }
  if (r.url.path.endsWith('logout')) {
    return http.Response('', 204);
  }
  return null;
}

Json row([Json extra = const {}]) => {
  'id': 'attempt-1',
  'flow': 'PLATFORM_TO_RIDER',
  'currency': 'EGP',
  'amountPiasters': 1250,
  'beneficiaryLabel': 'المندوب الأصلي',
  'merchantLabel': 'محل المستحقات • الفرع',
  'state': 'PROVIDER_CONFIRMED',
  'version': 4,
  'createdAt': time,
  'createdAtCairo': '٢٢ نوفمبر • ٨ صباحًا',
  'acknowledgedByBeneficiary': false,
  'acknowledgedAt': null,
  'acknowledgedAtCairo': null,
  'canAcknowledge': true,
  'isSandbox': true,
  'verifiedFunds': false,
  'financialPosting': false,
  ...extra,
};
Json page(List<Json> items, {String? before}) => {
  'items': items,
  'nextBefore': before,
  'isSandbox': true,
  'verifiedFunds': false,
  'financialPosting': false,
};
Json receipt() => {
  'id': 'attempt-1',
  'acknowledgedByBeneficiary': true,
  'acknowledgedAt': time,
  'acknowledgedAtCairo': 'توقيت القاهرة التجريبي',
  'isSandbox': true,
  'verifiedFunds': false,
  'financialPosting': false,
};
Future<void> login(TayarakApi api) => api.login(
  '+19950000000000',
  'synthetic test password',
  requiredRole: 'RIDER',
);
Widget app(TayarakApi api) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: BeneficiaryReceiptsScreen(api: api),
);
void viewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(360, 1200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

void main() {
  testWidgets(
    'posted sandbox receipt history displays its own state and cannot acknowledge again',
    (tester) async {
      viewport(tester);
      final posted = row({
        'state': 'EXECUTED',
        'version': 5,
        'acknowledgedByBeneficiary': true,
        'acknowledgedAt': time,
        'acknowledgedAtCairo': 'توقيت القاهرة',
        'canAcknowledge': false,
      });
      for (final bad in <Json>[
        {'version': 4},
        {'canAcknowledge': true},
        {
          'acknowledgedByBeneficiary': false,
          'acknowledgedAt': null,
          'acknowledgedAtCairo': null,
        },
      ]) {
        expect(
          () => BeneficiaryAttempt.fromJson({...posted, ...bad}),
          throwsA(isA<ApiException>()),
        );
      }
      var writes = 0;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) return a;
          if (r.method == 'POST') writes++;
          return reply(page([posted]));
        }),
      );
      addTearDown(api.close);
      await login(api);
      await tester.pumpWidget(app(api));
      await tester.pumpAndSettle();
      expect(
        find.text('قيد صرف تجريبي مسجل • مش تحويل بنك حقيقي'),
        findsOneWidget,
      );
      expect(
        find.widgetWithText(FilledButton, 'تأكيد استلام المستحقات التجريبي'),
        findsNothing,
      );
      expect(writes, 0);
      expect(tester.takeException(), isNull);
    },
  );
  test('beneficiary model rejects live money, foreign parties/currency and inconsistent provider receipt states', () {
    for (final extra in <Json>[
      {'isSandbox': false},
      {'verifiedFunds': true},
      {'financialPosting': true},
      {'currency': 'USD'},
      {'flow': 'PLATFORM_TO_MERCHANT'},
      {'amountPiasters': 1.5},
      {'amountPiasters': 0},
      {'amountPiasters': 2147483648},
      {'state': 'EXECUTED'},
      {'version': 0},
      {'createdAt': 'invalid'},
      {'acknowledgedByBeneficiary': true},
      {'state': 'OUTCOME_UNKNOWN'},
    ]) {
      expect(
        () => BeneficiaryAttempt.fromJson(row(extra)),
        throwsA(isA<ApiException>()),
      );
    }
    final model = BeneficiaryAttempt.fromJson(row());
    expect(model.piasters, 1250);
    expect(model.createdAt.isUtc, true);
  });
  testWidgets(
    'receipt consent and uncertain retry preserve the exact key/version/amount without cash or location calls',
    (tester) async {
      viewport(tester);
      var attempts = 0;
      String? key, body;
      final calls = <String>[];
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          calls.add(r.url.path);
          final a = auth(r);
          if (a != null) {
            return a;
          }
          if (r.method == 'POST') {
            expect(
              r.url.path,
              '/api/finance/beneficiary/attempts/attempt-1/acknowledgement',
            );
            expect(jsonDecode(r.body), {
              'expectedVersion': 4,
              'amountPiasters': 1250,
              'acknowledge': true,
            });
            attempts++;
            if (attempts == 1) {
              key = r.headers['Idempotency-Key'];
              body = r.body;
              throw http.ClientException('Synthetic uncertain receipt');
            }
            expect(r.headers['Idempotency-Key'], key);
            expect(r.body, body);
            return reply(receipt(), 201);
          }
          expect(r.url.queryParameters.containsKey('vendorOrderId'), false);
          return reply(
            page([
              row(
                attempts > 1
                    ? {
                        'acknowledgedByBeneficiary': true,
                        'acknowledgedAt': time,
                        'acknowledgedAtCairo': 'توقيت القاهرة',
                        'canAcknowledge': false,
                      }
                    : {},
              ),
            ]),
          );
        }),
      );
      addTearDown(api.close);
      await login(api);
      await tester.pumpWidget(app(api));
      await tester.pumpAndSettle();
      final button = find.widgetWithText(
        FilledButton,
        'تأكيد استلام المستحقات التجريبي',
      );
      expect(tester.widget<FilledButton>(button).onPressed, isNull);
      await tester.ensureVisible(find.byType(CheckboxListTile));
      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(attempts, 1);
      expect(find.text('محل المستحقات • الفرع'), findsNothing);
      await tester.tap(find.text('إعادة تأكيد نفس الاستلام'));
      await tester.pumpAndSettle();
      expect(attempts, 2);
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.textContaining('تأكيد الاستلام مسجل'), findsOneWidget);
      expect(
        calls.any((p) => p.contains('location') || p.contains('offers')),
        false,
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'a revoked beneficiary read removes private labels, amounts and receipt controls',
    (tester) async {
      viewport(tester);
      var revoked = false;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient(
          (r) async =>
              auth(r) ?? (revoked ? reply({}, 403) : reply(page([row()]))),
        ),
      );
      addTearDown(api.close);
      await login(api);
      await tester.pumpWidget(app(api));
      await tester.pumpAndSettle();
      expect(find.text('محل المستحقات • الفرع'), findsOneWidget);
      revoked = true;
      await tester.ensureVisible(find.text('تحديث سجل الاستلام'));
      await tester.tap(find.text('تحديث سجل الاستلام'));
      await tester.pumpAndSettle();
      expect(find.text('محل المستحقات • الفرع'), findsNothing);
      expect(find.text(egp(1250)), findsNothing);
      expect(find.byType(CheckboxListTile), findsNothing);
    },
  );
  testWidgets(
    'logout during an in-flight beneficiary read cannot revive historical private money',
    (tester) async {
      final arrived = Completer<void>(), waiting = Completer<http.Response>();
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          arrived.complete();
          return waiting.future;
        }),
      );
      addTearDown(api.close);
      await login(api);
      await tester.pumpWidget(app(api));
      await tester.pump();
      await arrived.future;
      await api.logout();
      waiting.complete(reply(page([row()])));
      await tester.pumpAndSettle();
      expect(api.authenticated, false);
      expect(find.text('محل المستحقات • الفرع'), findsNothing);
      expect(find.byType(CheckboxListTile), findsNothing);
    },
  );
  testWidgets(
    'historical receipt pagination is scoped by the server cursor and duplicates clear the private view',
    (tester) async {
      viewport(tester);
      var duplicate = false;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          final a = auth(r);
          if (a != null) {
            return a;
          }
          expect(r.url.queryParameters.containsKey('riderId'), false);
          expect(r.url.queryParameters.containsKey('vendorOrderId'), false);
          if (r.url.queryParameters['before'] != null) {
            expect(r.url.queryParameters['before'], 'attempt-1');
            return reply(
              page([
                row({
                  'id': duplicate ? 'attempt-1' : 'attempt-2',
                  'merchantLabel': 'محل أقدم',
                  'canAcknowledge': false,
                  'state': 'OUTCOME_UNKNOWN',
                }),
              ]),
            );
          }
          return reply(
            page([
              row({'canAcknowledge': false, 'state': 'OUTCOME_UNKNOWN'}),
            ], before: 'attempt-1'),
          );
        }),
      );
      addTearDown(api.close);
      await login(api);
      await tester.pumpWidget(app(api));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('سجلات استلام أقدم'));
      await tester.tap(find.text('سجلات استلام أقدم'));
      await tester.pumpAndSettle();
      expect(find.text('محل أقدم'), findsOneWidget);
      expect(find.byType(CheckboxListTile), findsNothing);
      await tester.ensureVisible(find.text('تحديث سجل الاستلام'));
      await tester.tap(find.text('تحديث سجل الاستلام'));
      await tester.pumpAndSettle();
      duplicate = true;
      await tester.ensureVisible(find.text('سجلات استلام أقدم'));
      await tester.tap(find.text('سجلات استلام أقدم'));
      await tester.pumpAndSettle();
      expect(find.text('محل المستحقات • الفرع'), findsNothing);
      expect(find.text('سجل استلام مكرر. حدّث البيانات.'), findsOneWidget);
    },
  );
  testWidgets(
    'live or malformed receipt metadata never displays a beneficiary amount or acknowledgement',
    (tester) async {
      for (final patch in <Json>[
        {'isSandbox': false},
        {'verifiedFunds': true},
        {'financialPosting': true},
      ]) {
        final api = TayarakApi(
          base: Uri.parse('https://synthetic.example/api/'),
          transport: MockClient(
            (r) async =>
                auth(r) ??
                reply({
                  ...page([row()]),
                  ...patch,
                }),
          ),
        );
        await login(api);
        await tester.pumpWidget(app(api));
        await tester.pumpAndSettle();
        expect(find.text('محل المستحقات • الفرع'), findsNothing);
        expect(find.text(egp(1250)), findsNothing);
        expect(find.byType(CheckboxListTile), findsNothing);
        await tester.pumpWidget(const SizedBox());
        api.close();
      }
    },
  );
}
