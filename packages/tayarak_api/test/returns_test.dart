import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

const markers = {
  'isSandbox': true,
  'financialMovement': false,
  'refundRecorded': false,
  'refundPromised': false,
};
Json row({
  String state = 'WITH_RIDER',
  List<String> actions = const ['RIDER_HANDED_BACK', 'RIDER_REPORTED_PROBLEM'],
  int version = 1,
}) => {
  ...markers,
  'id': 'case-1',
  'orderId': 'order-1',
  'origin': 'CANCELLATION',
  'reason': 'ORDER_CANCELLED',
  'state': state,
  'version': version,
  'branchLabel': 'فرع تجريبي طويل الاسم جدًا علشان يلف',
  'vendorName': 'محل تجريبي',
  'branchAddress': 'شارع تجريبي طويل',
  'goodsPiasters': 12550,
  'items': [
    {'name': 'منتج تجريبي', 'qty': 2},
  ],
  'events': [
    for (var v = 1; v <= version; v++)
      {
        'version': v,
        'kind': v == 1 ? 'OPENED' : 'RIDER_HANDED_BACK',
        'state': v == version ? state : 'WITH_RIDER',
        'reason': null,
        'note': null,
        'byMe': v > 1,
        'occurredAtCairo': '2026-12-02 18:00',
      },
  ],
  'actions': actions,
};
Json page(List<Json> items) => {...markers, 'items': items, 'nextBefore': null};
Json get options => {
  ...markers,
  'hold': null,
  'policyVersion': 3,
  'openUntilCairo': '2026-12-04 18:00',
  'branches': [
    {
      'vendorOrderId': 'child-1',
      'label': 'فرع تجريبي',
      'canRequest': true,
      'returnCaseId': null,
      'reasons': ['DAMAGED_ITEM', 'MISSING_ITEM'],
      'items': [
        {'orderItemId': 'line-1', 'name': 'منتج تجريبي', 'qty': 2},
      ],
    },
  ],
};
http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(
  String role,
  Future<http.Response> Function(http.Request) handler,
) async {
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
      if (path.endsWith('logout')) return reply({'loggedOut': true});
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
  test('a return that claims money moved is refused', () {
    ReturnCase.fromJson(row());
    for (final claim in [
      {'financialMovement': true},
      {'refundRecorded': true},
      {'refundPromised': true},
      {'isSandbox': false},
      {'state': 'REFUNDED'},
      {'origin': 'OTHER'},
      {'version': 2},
      {'events': <Json>[]},
    ]) {
      expect(
        () => ReturnCase.fromJson({...row(), ...claim}),
        throwsA(isA<ApiException>()),
        reason: '$claim',
      );
    }
  });

  testWidgets(
    'Rider confirms first, and an unknown outcome repeats one command',
    (tester) async {
      final sent = <http.Request>[];
      var recorded = false;
      final api = await signedIn('RIDER', (request) async {
        if (request.method == 'GET') {
          expect(request.url.path, '/api/rider/return-cases');
          return reply(
            page([
              if (recorded)
                row(state: 'AWAITING_MERCHANT', actions: const [], version: 2)
              else
                row(),
            ]),
          );
        }
        sent.add(request);
        if (sent.length == 1) return reply({}, 500);
        recorded = true;
        return reply(
          row(state: 'AWAITING_MERCHANT', actions: const [], version: 2),
        );
      });
      await show(tester, ReturnsScreen(api: api), scale: 2);
      expect(tester.takeException(), isNull);
      await press(tester, find.text('سلّمت البضاعة للفرع'));
      final submit = find.widgetWithText(FilledButton, 'تسجيل الخطوة');
      expect(tester.widget<FilledButton>(submit).onPressed, isNull);
      await press(tester, find.byType(CheckboxListTile));
      await press(tester, submit);
      expect(sent, hasLength(1));
      // Nothing else can be recorded until the first step's fate is known.
      expect(find.text('تأكيد نفس الخطوة'), findsOneWidget);
      final step = find.widgetWithText(FilledButton, 'سلّمت البضاعة للفرع');
      await tester.scrollUntilVisible(
        step,
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(tester.widget<FilledButton>(step).onPressed, isNull);
      await tester.scrollUntilVisible(
        find.text('تأكيد نفس الخطوة'),
        -200,
        scrollable: find.byType(Scrollable).first,
      );
      await press(tester, find.text('تأكيد نفس الخطوة'));
      expect(sent, hasLength(2));
      expect(sent[1].body, sent[0].body);
      expect(
        sent[1].headers['idempotency-key'],
        sent[0].headers['idempotency-key'],
      );
      expect(jsonDecode(sent[0].body), {
        'expectedVersion': 1,
        'action': 'RIDER_HANDED_BACK',
        'confirm': true,
      });
      expect(find.text('الخطوة اتسجلت في سجل المرتجع.'), findsOneWidget);
      expect(find.text('تأكيد نفس الخطوة'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets('a refused step is dropped and the current record is shown', (
    tester,
  ) async {
    var reads = 0;
    final api = await signedIn('RIDER', (request) async {
      if (request.method == 'POST') return reply({}, 409);
      reads++;
      return reply(
        page([
          reads == 1
              ? row()
              : row(state: 'DISPUTED', actions: const [], version: 2),
        ]),
      );
    });
    await show(tester, ReturnsScreen(api: api));
    await press(tester, find.text('في مشكلة'));
    final submit = find.widgetWithText(FilledButton, 'تسجيل الخطوة');
    await press(tester, find.byType(CheckboxListTile));
    expect(
      tester.widget<FilledButton>(submit).onPressed,
      isNull,
      reason: 'a problem needs a reason',
    );
    await press(tester, find.text('البضاعة اتضررت'));
    await press(tester, submit);
    expect(reads, 2);
    expect(find.text('تأكيد نفس الخطوة'), findsNothing);
    expect(find.text('نزاع عند الإدارة'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'QA 1.0.0 re-test: the returns list reads again on resume and every 15 s',
    (tester) async {
      var reads = 0;
      var state = 'WITH_RIDER';
      final api = await signedIn('RIDER', (request) async {
        reads++;
        return reply(
          page([
            state == 'WITH_RIDER'
                ? row()
                : row(state: state, actions: const [], version: 2),
          ]),
        );
      });
      await show(tester, ReturnsScreen(api: api));
      expect(reads, 1);
      state = 'DISPUTED';
      for (final step in [
        AppLifecycleState.inactive,
        AppLifecycleState.hidden,
        AppLifecycleState.paused,
        AppLifecycleState.hidden,
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(step);
      }
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(find.text('نزاع عند الإدارة'), findsOneWidget);
      await tester.pump(const Duration(seconds: 15));
      await tester.pumpAndSettle();
      expect(reads, 3);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 30));
      expect(reads, 3, reason: 'no reads after the screen closed');
      api.close();
    },
  );

  testWidgets('ending the session removes private return rows', (tester) async {
    final api = await signedIn('RIDER', (_) async => reply(page([row()])));
    await show(tester, ReturnsScreen(api: api));
    expect(find.textContaining('شارع تجريبي'), findsOneWidget);
    await api.logout();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.textContaining('شارع تجريبي'), findsNothing);
    expect(find.text('الجلسة انتهت'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'customer reports only chosen items and is not promised a refund',
    (tester) async {
      Json? body;
      final api = await signedIn('CUSTOMER', (request) async {
        if (request.url.path.endsWith('return-options')) return reply(options);
        if (request.method == 'POST') {
          expect(request.url.path, '/api/customer/orders/order-1/return-cases');
          body = jsonDecode(request.body) as Json;
          return reply({
            ...row(state: 'AWAITING_MERCHANT', actions: const []),
            'origin': 'AFTER_DELIVERY',
            'reason': 'DAMAGED_ITEM',
          });
        }
        return reply(page([]));
      });
      await show(
        tester,
        ReturnRequestScreen(api: api, orderId: 'order-1'),
        scale: 1.6,
      );
      expect(tester.takeException(), isNull);
      await press(tester, find.byType(TayarakSelect<ReturnableBranch>));
      await press(tester, find.text('فرع تجريبي').last);
      final submit = find.widgetWithText(FilledButton, 'إرسال البلاغ للفرع');
      await press(tester, find.byTooltip('زيادة منتج تجريبي'));
      await press(tester, find.text('منتج تالف'));
      await tester.ensureVisible(submit);
      expect(tester.widget<FilledButton>(submit).onPressed, isNull);
      expect(find.textContaining('مش وعد باسترداد'), findsOneWidget);
      await press(tester, find.byType(CheckboxListTile));
      await press(tester, submit);
      expect(body, {
        'vendorOrderId': 'child-1',
        'policyVersion': 3,
        'reason': 'DAMAGED_ITEM',
        'items': [
          {'orderItemId': 'line-1', 'qty': 1},
        ],
        'confirm': true,
      });
      expect(find.byType(ReturnsScreen), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets('a closed window explains itself and offers no form', (
    tester,
  ) async {
    final api = await signedIn(
      'CUSTOMER',
      (_) async => reply({...options, 'hold': 'WINDOW_CLOSED'}),
    );
    await show(tester, ReturnRequestScreen(api: api, orderId: 'order-1'));
    expect(find.text('مدة البلاغ بعد التسليم خلصت.'), findsOneWidget);
    expect(find.text('إرسال البلاغ للفرع'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  for (final role in ['RIDER', 'CUSTOMER']) {
    testWidgets('a Rider return notice opens returns only for a Rider: $role', (
      tester,
    ) async {
      final api = await signedIn(
        role,
        (request) async => request.url.path.endsWith('notifications')
            ? reply({
                'items': [
                  {
                    'id': 'notice-1',
                    'kind': 'RETURN_UPDATED',
                    'title': 'تحديث مرتجع',
                    'orderId': 'order-1',
                    'channel': 'return',
                    'resourceType': 'RIDER_RETURN',
                    'read': true,
                  },
                ],
                'nextBefore': null,
              })
            : reply(page([row()])),
      );
      await show(tester, NotificationsScreen(api: api));
      // The whole row is the button; it opens nothing for a customer.
      final open = find.descendant(
        of: find.byKey(const ValueKey('notice-notice-1')),
        matching: find.byType(InkWell),
      );
      expect(
        tester.widget<InkWell>(open).onTap,
        role == 'RIDER' ? isNotNull : isNull,
      );
      if (role == 'RIDER') {
        await press(tester, open);
        expect(find.byType(ReturnsScreen), findsOneWidget);
      }
      await tester.pumpWidget(const SizedBox());
      api.close();
    });
  }
}
