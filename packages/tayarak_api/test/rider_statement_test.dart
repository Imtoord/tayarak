import 'dart:async';
import 'dart:convert';

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/rider_statement_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'english_check.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// What GET live/rider/statement answers (synthetic): the reversed commission payment is listed, not counted.
Json statement() => {
  'period': 'WEEK',
  'currency': 'EGP',
  'periodStart': '2026-12-04T22:00:00.000Z',
  'periodEnd': '2026-12-11T22:00:00.000Z',
  'summary': {
    'trips': 2,
    'goodsCollectedPiasters': 45000,
    'feesCollectedPiasters': 6000,
    'cashCollectedPiasters': 51000,
    'goodsPaidToShopsPiasters': 45000,
    'goodsRefundedByShopsPiasters': 0,
    'commissionAccruedPiasters': 1200,
    'commissionPaidPiasters': 0,
  },
  'position': {
    'net_cash_piasters': 4800,
    'commission_outstanding_piasters': 1200,
  },
  'rows': [
    {
      'id': 'e1',
      'kind': 'CUSTOMER_FEE_COLLECTION',
      'amountPiasters': 3000,
      'orderId': 'o1',
      'recordedAt': '2026-12-05T10:00:00.000Z',
    },
    {
      'id': 'e2',
      'kind': 'RIDER_COMMISSION_PAYMENT',
      'amountPiasters': 1200,
      'evidenceReference': '=HYPERLINK("x")',
      'recordedAt': '2026-12-06T10:00:00.000Z',
      'reversedBy': {'id': 'e3'},
    },
  ],
};

/// The same week with a payout the Rider has not answered yet.
Json withPayout() => statement()
  ..['rows'] = [
    {
      'id': 'e9',
      'kind': 'ANYTHING_REFUSAL_REIMBURSEMENT',
      'amountPiasters': 3000,
      'orderId': 'o1',
      'recordedAt': '2026-12-05T10:00:00.000Z',
    },
  ];

/// [answer] takes the writes; without it every call gets the statement.
Future<(TayarakApi, List<Map<String, String>>)> signedIn({
  Json Function() page = statement,
  Future<http.Response> Function(http.Request)? answer,
}) async {
  final asked = <Map<String, String>>[];
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('auth/me')) {
        return json({'id': 'me', 'role': 'RIDER', 'displayName': 'تجريبي'});
      }
      if (request.method == 'POST' && answer != null) return answer(request);
      asked.add(request.url.queryParameters);
      return json(page());
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: 'RIDER');
  return (api, asked);
}

void main() {
  test('the file has the same numbers as the screen, in Cairo time, and no formula can run', () {
    final s = LiveStatement.fromJson(statement());
    expect(s.summary!.trips, 2);
    expect(s.rows[1].reversed, isTrue);
    final lines = Map.fromEntries(
      liveStatementLines(s).map((l) => MapEntry(l.label, l.value)),
    );
    expect(lines['إجمالي الكاش اللي اتحصّل'], '510.00');
    expect(lines['عمولة لسه عليك (كل الفترات)'], '12.00');
    final file = liveStatementCsv(s);
    expect(file.startsWith('\uFEFF'), isTrue);
    expect(file, contains('"إجمالي الكاش اللي اتحصّل","510.00"'));
    expect(file, contains('"2026-12-05 12:00"'));
    expect(file, contains('"\'=HYPERLINK(""x"")"'));
    for (final (v, out) in [
      ('-5', '"\'-5"'),
      ('+20', '"\'+20"'),
      ('@a', '"\'@a"'),
      ('عادي', '"عادي"'),
    ]) {
      expect(csvCell(v), out);
    }
    expect(plainPounds(-250), '-2.50');
    expect(liveStatementText(s), contains('عدد المشاوير: 2'));
  });

  test('an older service without the summary still reads', () {
    final old = statement()..remove('summary');
    expect(LiveStatement.fromJson(old).summary, isNull);
  });

  testWidgets('shows the week, moves by week and month, and copies the file', (
    tester,
  ) async {
    final (api, asked) = await signedIn();
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    tester.view
      ..physicalSize = const Size(390, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        home: RiderStatementScreen(api: api, now: DateTime.utc(2026, 12, 9)),
      ),
    );
    await tester.pumpAndSettle();
    expect(asked.last, {'weekOf': '2026-12-09'});
    expect(find.text('عدد المشاوير'), findsOneWidget);
    // Read from the right: the order's code, then the day.
    final line = tester.renderObject<RenderParagraph>(
      find.textContaining('5 ديسمبر'),
    );
    double left(String part) {
      final at = line.text.toPlainText().indexOf(part);
      return line
          .getBoxesForSelection(
            TextSelection(baseOffset: at, extentOffset: at + part.length),
          )
          .single
          .left;
    }

    expect(left('O1'), greaterThan(left('5')));
    // What stands over all periods is a panel of its own.
    double panelOf(String label) => tester
        .getTopLeft(
          find.ancestor(
            of: find.text(label),
            matching: find.byType(RiderPanel),
          ),
        )
        .dy;
    expect(panelOf('دفعته للمحلات'), panelOf('عدد المشاوير'));
    expect(
      panelOf('عمولة لسه عليك (كل الفترات)'),
      greaterThan(panelOf('عدد المشاوير')),
    );
    expect(find.text('غرامات دفعتها'), findsNothing, reason: 'never had one');
    await tester.tap(find.byTooltip('الفترة اللي قبلها'));
    await tester.pumpAndSettle();
    expect(asked.last, {'weekOf': '2026-12-02'});
    await tester.tap(find.text('شهر'));
    await tester.pumpAndSettle();
    expect(asked.last, {'monthOf': '2026-12'});
    await tester.tap(find.text('انسخ الكشف (CSV)'));
    await tester.pumpAndSettle();
    expect(copied, startsWith('\uFEFF'));
    expect(copied, contains('510.00'));
    expect(copied, contains('"غرامات دفعتها","0.00"'));
    final button = tester.getSize(find.byTooltip('الفترة اللي بعدها'));
    expect(button.height >= 48 && button.width >= 48, isTrue);
  });

  testWidgets(
    'an answer about a payout that did not go through says why, and a second tap is the same answer',
    (tester) async {
      tester.view
        ..physicalSize = const Size(390, 2400)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final keys = <String?>[];
      var refuse = false;
      final (api, asked) = await signedIn(
        page: withPayout,
        answer: (request) async {
          keys.add(request.headers['Idempotency-Key']);
          if (refuse) return json({'message': 'Already answered'}, 409);
          throw http.ClientException('no network');
        },
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          home: RiderStatementScreen(api: api, now: DateTime.utc(2026, 12, 6)),
        ),
      );
      await tester.pumpAndSettle();
      final button = find.textContaining('من المنصة');
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.byType(Notice), findsOneWidget);
      expect(find.textContaining('مفيش اتصال'), findsOneWidget);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(keys, hasLength(2));
      expect(keys.toSet(), hasLength(1), reason: 'the same key');

      // A refusal reads the page again, and still says why.
      refuse = true;
      final reads = asked.length;
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(asked.length, reads + 1);
      expect(find.byType(Notice), findsOneWidget);
      await tester.tap(find.text('مستلمتش الفلوس'));
      await tester.pumpAndSettle();
      expect(keys.last, isNot(keys.first), reason: 'another answer');
    },
  );

  testWidgets('leaving while an answer is on its way is quiet', (tester) async {
    final gate = Completer<http.Response>();
    final (api, _) = await signedIn(
      page: withPayout,
      answer: (_) => gate.future,
    );
    tester.view
      ..physicalSize = const Size(390, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: RiderStatementScreen(api: api, now: DateTime.utc(2026, 12, 6)),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('من المنصة'));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    gate.complete(json({'entryId': 'e9', 'answer': 'CONFIRMED'}));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'arrows point forward: Flutter mirrors them in Arabic by itself',
    (tester) async {
      final (api, _) = await signedIn();
      for (final direction in TextDirection.values) {
        await tester.pumpWidget(
          MaterialApp(
            theme: tayarakTheme(),
            builder: (context, child) =>
                Directionality(textDirection: direction, child: child!),
            home: Scaffold(
              body: ListView(
                children: [
                  KitRow(icon: Icons.person, title: 'صف', onTap: () {}),
                  const StepChips(pickup: true, left: 2),
                ],
              ),
            ),
          ),
        );
        expect(find.byIcon(Icons.chevron_right), findsNWidgets(2));
        expect(find.byIcon(Icons.chevron_left), findsNothing);
      }
      await tester.pumpWidget(
        MaterialApp(home: RiderStatementScreen(api: api)),
      );
      await tester.pumpAndSettle();
      for (final (tooltip, icon) in [
        ('الفترة اللي قبلها', Icons.chevron_left),
        ('الفترة اللي بعدها', Icons.chevron_right),
      ]) {
        expect(
          find.descendant(
            of: find.byTooltip(tooltip),
            matching: find.byIcon(icon),
          ),
          findsOneWidget,
        );
      }
    },
  );

  testWidgets('holds no Arabic of its own in English', (tester) async {
    useEnglish();
    final (api, _) = await signedIn();
    await showEnglish(
      tester,
      RiderStatementScreen(api: api, now: DateTime.utc(2026, 12, 9)),
    );
    expect(arabicLeft(tester), isEmpty);
  });
}
