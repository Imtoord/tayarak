import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

const markers = {
  'isSandbox': true,
  'realMoneyMoved': false,
  'payoutCreated': false,
  'providerRequestSent': false,
};
const money = {
  'deliveryFeePiasters': 10000,
  'commissionPiasters': 2000,
  'riderEarningsPiasters': 8000,
  'goodsPiasters': 50000,
};
Json event(int version, String kind, {int? amount, String? reason}) => {
  'version': version,
  'kind': kind,
  'answersVersion': null,
  'amountPiasters': amount,
  'reason': reason,
  'note': null,
  'occurredAtCairo': '2026-12-05 00:10',
};
Json line([int vendors = 30]) => {
  ...money,
  'deliveryId': 'delivery-1',
  'vendorCount': vendors,
  'commissionBps': 2000,
  'deliveredAtCairo': '2026-12-03 18:00',
};
Json statement([Json change = const {}]) => {
  ...markers,
  ...money,
  'id': 'statement-1',
  'state': 'DUE',
  'cycle': 'WEEKLY',
  'version': 1,
  'deliveries': 2,
  'periodStart': '2026-11-27T22:00:00.000Z',
  'periodStartCairo': '2026-11-28 00:00',
  'periodEnd': '2026-12-04T22:00:00.000Z',
  'periodEndCairo': '2026-12-05 00:00',
  'adjustmentsPiasters': 0,
  'paidPiasters': 0,
  'waitingPiasters': 0,
  'balancePiasters': 2000,
  'events': [event(1, 'CLOSED')],
  'actions': ['RIDER_DECLARED_PAYMENT', 'RIDER_DISPUTED'],
  ...change,
};
Json accrual() => {
  ...markers,
  'cycle': 'WEEKLY',
  'accrual': {
    ...money,
    'cycle': 'WEEKLY',
    'periodStart': '2026-12-04T22:00:00.000Z',
    'periodStartCairo': '2026-12-05 00:00',
    'periodEnd': '2026-12-11T22:00:00.000Z',
    'periodEndCairo': '2026-12-12 00:00',
    'periodEnded': false,
    'deliveries': 1,
    'lines': [line()],
  },
};
http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler, {
  String role = 'RIDER',
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('login')) {
        return reply({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('/me')) {
        return reply({'id': 'user-1', 'displayName': 'تجريبي', 'role': role});
      }
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password only',
    requiredRole: role,
  );
  return api;
}

Future<void> show(
  WidgetTester tester,
  Widget screen, {
  double scale = 1,
}) async {
  tester.view
    ..physicalSize = const Size(360, 800)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: tayarakTheme(),
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: screen,
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> press(WidgetTester tester, Finder finder) async {
  if (finder.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      finder,
      200,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  test('refuses a statement whose numbers or safety flags do not agree', () {
    expect(Settlement.fromJson(statement()).payable, 2000);
    expect(
      Settlement.fromJson(
        statement({
          'adjustmentsPiasters': -2500,
          'balancePiasters': -500,
          'state': 'RIDER_CREDIT',
        }),
      ).balance,
      -500,
    );
    for (final bad in <Json>[
      {'realMoneyMoved': true},
      {'payoutCreated': true},
      {'providerRequestSent': true},
      {'isSandbox': false},
      {'balancePiasters': 1999},
      {'riderEarningsPiasters': 8001},
      {'state': 'PAID_OUT'},
      {'version': 2},
      {'events': []},
      {
        'events': [event(1, 'RIDER_DISPUTED')],
      },
    ]) {
      expect(
        () => Settlement.fromJson(statement(bad)),
        throwsA(isA<ApiException>()),
        reason: '$bad',
      );
    }
  });

  test('never declares more than is still payable', () async {
    final api = await signedIn((_) async => reply({}));
    final row = Settlement.fromJson(statement({'waitingPiasters': 1500}));
    expect(api.declarePayment(row, 500, 'CASH').body['amountPiasters'], 500);
    for (final (amount, method) in [(501, 'CASH'), (0, 'CASH'), (5, 'CARD')]) {
      expect(
        () => api.declarePayment(row, amount, method),
        throwsA(isA<ApiException>()),
      );
    }
  });

  test('another role cannot read or write a Rider account', () async {
    var calls = 0;
    final api = await signedIn((_) async {
      calls++;
      return reply({});
    }, role: 'CUSTOMER');
    final command = api.disputeSettlement(
      Settlement.fromJson(statement()),
      'سبب',
    );
    for (final call in [
      () => api.settlements(),
      () => api.currentAccrual(),
      () => api.sendSettlement(command),
    ]) {
      await expectLater(call(), throwsA(isA<ApiException>()));
    }
    expect(calls, 0);
  });

  testWidgets('shows the running account and statements at large text', (
    tester,
  ) async {
    final api = await signedIn(
      (request) async => request.url.path.endsWith('current')
          ? reply(accrual())
          : reply({
              ...markers,
              'items': [statement()],
              'nextBefore': null,
            }),
    );
    await show(tester, SettlementsScreen(api: api), scale: 2);
    expect(tester.takeException(), isNull);
    expect(find.text('نصيبك من رسوم التوصيل'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('تفاصيل الكشف'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('keeps one payment command while its outcome is unknown', (
    tester,
  ) async {
    final posts = <http.Request>[];
    var paid = false;
    final api = await signedIn((request) async {
      if (request.method == 'POST') {
        posts.add(request);
        if (posts.length == 1) throw http.ClientException('offline');
        paid = true;
        return reply(_declared());
      }
      return reply({
        ...markers,
        'settlement': paid ? _declared() : statement(),
        'lines': [line(1)],
        'nextAfter': null,
      });
    });
    await show(tester, SettlementScreen(api: api, id: 'statement-1'));
    await press(tester, find.text('سجّل إنك سددت'));
    final submit = find.widgetWithText(FilledButton, 'تسجيل السداد');
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.enterText(find.byType(TextField), '٢٠٫٠١');
    expect(find.text('20.01'), findsOneWidget);
    await press(tester, find.text('إنستا باي'));
    await press(tester, find.byType(CheckboxListTile));
    await press(tester, submit);
    expect(posts, isEmpty);
    expect(find.text('راجع المبلغ وطريقة السداد.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '٢٠');
    await press(tester, submit);
    expect(posts.length, 1);
    await press(tester, find.text('تأكيد نفس الخطوة'));
    expect(posts.length, 2);
    expect(posts[0].body, posts[1].body);
    expect(
      posts[0].headers['idempotency-key'],
      posts[1].headers['idempotency-key'],
    );
    expect(posts[0].headers['idempotency-key'], isNotNull);
    expect(jsonDecode(posts[0].body), {
      'expectedVersion': 1,
      'action': 'RIDER_DECLARED_PAYMENT',
      'amountPiasters': 2000,
      'reason': 'INSTAPAY',
      'confirm': true,
    });
    expect(find.text('الخطوة اتسجلت في الكشف.'), findsOneWidget);
    expect(find.text('تأكيد نفس الخطوة'), findsNothing);
  });

  testWidgets('a stale dispute refreshes the statement and shows why', (
    tester,
  ) async {
    var reads = 0;
    final api = await signedIn((request) async {
      if (request.method == 'POST') return reply({}, 409);
      reads++;
      return reply({
        ...markers,
        'settlement': statement(),
        'lines': [line()],
        'nextAfter': null,
      });
    });
    await show(tester, SettlementScreen(api: api, id: 'statement-1'));
    await press(tester, find.text('في رقم غلط؟ اعترض'));
    await tester.enterText(find.byType(TextField), 'توصيلة ناقصة');
    await tester.pump();
    await press(tester, find.text('إرسال الاعتراض'));
    expect(reads, 2);
    expect(find.byType(Notice), findsOneWidget);
    expect(find.text('تأكيد نفس الخطوة'), findsNothing);
  });
}

Json _declared() => statement({
  'version': 2,
  'state': 'IN_REVIEW',
  'waitingPiasters': 2000,
  'actions': ['RIDER_DISPUTED'],
  'events': [
    event(1, 'CLOSED'),
    event(2, 'RIDER_DECLARED_PAYMENT', amount: 2000, reason: 'INSTAPAY'),
  ],
});
