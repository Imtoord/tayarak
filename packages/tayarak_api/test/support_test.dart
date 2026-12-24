import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json ticket([Json change = const {}]) => {
  'id': 't1',
  'code': 'TCK001',
  'topic': 'LATE',
  'status': 'OPEN',
  'version': 3,
  'orderId': 'order-abc123',
  'orderCode': 'ABC123',
  'preview': 'الطلب اتأخر',
  'lastMessageAt': '2026-12-03T13:05:00.000Z',
  'unread': false,
  ...change,
};

Future<TayarakApi> signedIn(
  String role,
  Future<http.Response> Function(http.Request) handler,
) async {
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
        return json({'id': 'me', 'role': role, 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

void main() {
  test('tells the time in Egypt in winter and in summer', () {
    expect(cairoMoment(DateTime.utc(2026, 12, 3, 13, 5)), contains('3:05 م'));
    expect(cairoMoment(DateTime.utc(2026, 7, 1, 21, 0)), contains('12:00 ص'));
    expect(cairoMoment(DateTime.utc(2026, 7, 1, 21, 0)), contains('2 يوليو'));
  });

  testWidgets('asks about an order once, even when the answer was lost', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    final keys = <String>[], bodies = <Json>[];
    final api = await signedIn('CUSTOMER', (request) async {
      if (request.method == 'POST') {
        keys.add(request.headers['Idempotency-Key']!);
        bodies.add(jsonDecode(request.body) as Json);
        return keys.length == 1 ? json({}, 500) : json(ticket(), 201);
      }
      return json({
        ...ticket(),
        'messages': [
          {
            'id': 'm1',
            'body': 'الطلب اتأخر',
            'fromStaff': false,
            'mine': true,
            'createdAt': '2026-12-03T13:05:00.000Z',
          },
        ],
      });
    });
    await tester.pumpWidget(
      app(SupportRequestScreen(api: api, orderId: 'order-abc123')),
    );
    await tester.tap(find.text('إرسال'));
    await tester.pumpAndSettle();
    expect(keys, isEmpty);
    await tester.enterText(find.byType(TextFormField), 'الطلب اتأخر');
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('إرسال'));
      await tester.pumpAndSettle();
    }
    expect(keys, hasLength(2));
    expect(keys.toSet(), hasLength(1));
    expect(bodies.last, {
      'topic': 'LATE',
      'message': 'الطلب اتأخر',
      'orderId': 'order-abc123',
    });
    expect(find.text('طلب مساعدة TCK001'), findsOneWidget);
    expect(find.text('مستني رد طيارك'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'a request that did not go out says why over «إرسال», with the keyboard open',
    (tester) async {
      tester.view
        ..physicalSize = const Size(360, 800)
        ..devicePixelRatio = 1
        ..viewInsets = const FakeViewPadding(bottom: 300);
      addTearDown(tester.view.reset);
      final api = await signedIn('RIDER', (request) async => json({}, 500));
      await tester.pumpWidget(app(SupportRequestScreen(api: api)));
      await tester.enterText(find.byType(TextFormField), 'الطلب اتأخر');
      await tester.pumpAndSettle();
      final press = find.widgetWithText(FilledButton, 'إرسال');
      await tester.tap(press);
      await tester.pumpAndSettle();
      final reason = find.text('تعذّر تنفيذ الخطوة. جرّب تاني.');
      expect(reason, findsOneWidget);
      expect(reason.hitTestable(), findsOneWidget);
      expect(
        tester.getRect(reason).bottom,
        lessThanOrEqualTo(tester.getRect(press).top),
      );
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets('shows a new reply, answers it and closes the request', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    final sent = <String>[];
    var status = 'WAITING', refused = false;
    final api = await signedIn('RIDER', (request) async {
      if (refused) return json({}, 404);
      if (request.method == 'PATCH') {
        sent.add(request.body);
        status = 'RESOLVED';
        return json(ticket({'status': status}));
      }
      if (request.method == 'POST') {
        sent.add(request.body);
        status = 'OPEN';
        return json({'id': 'm3'}, 201);
      }
      if (request.url.path.endsWith('support/tickets')) {
        return json({
          'items': [
            ticket({'status': status, 'unread': status == 'WAITING'}),
          ],
          'nextBefore': null,
        });
      }
      return json({
        ...ticket({'status': status}),
        'messages': [
          {
            'id': 'm2',
            'body': 'المحل بيجهّز',
            'fromStaff': true,
            'mine': false,
            'createdAt': '2026-12-03T13:05:00.000Z',
          },
        ],
      });
    });
    await tester.pumpWidget(app(SupportScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('رد جديد'), findsOneWidget);
    await tester.tap(find.text('الطلب متأخر • طلب ABC123'));
    await tester.pumpAndSettle();
    expect(find.text('المحل بيجهّز'), findsOneWidget);
    expect(find.text('طيارك رد عليك'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '  تمام ');
    await tester.tap(find.text('إرسال'));
    await tester.pumpAndSettle();
    expect(jsonDecode(sent.last), {'message': 'تمام'});
    await tester.tap(find.text('المشكلة اتحلت، اقفل الطلب'));
    await tester.pumpAndSettle();
    expect(jsonDecode(sent.last), {'expectedVersion': 3, 'status': 'RESOLVED'});
    expect(find.text('اتقفل'), findsOneWidget);
    refused = true;
    await tester.tap(find.byTooltip('تحديث الرسايل'));
    await tester.pumpAndSettle();
    expect(find.text('المحل بيجهّز'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets(
    'the form opens on the kind and the words the app gives, and sends them',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 3000);
      addTearDown(tester.view.reset);
      final bodies = <Json>[];
      final api = await signedIn('RIDER', (request) async {
        if (request.method == 'POST') {
          bodies.add(jsonDecode(request.body) as Json);
          return json(ticket(), 201);
        }
        return json({...ticket(), 'messages': <Json>[]});
      });
      await tester.pumpWidget(
        app(
          SupportRequestScreen(
            api: api,
            initialTopic: 'PAYMENT',
            initialText: 'رقم العمولة مش مظبوط',
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The kind is chosen and the words are there; both can still be changed.
      ChoicePill pill(String topic) =>
          tester.widget<ChoicePill>(find.byKey(ValueKey('topic-$topic')));
      expect(pill('PAYMENT').selected, isTrue);
      expect(pill('OTHER').selected, isFalse);
      expect(find.text('رقم العمولة مش مظبوط'), findsOneWidget);
      await tester.tap(find.text('إرسال'));
      await tester.pumpAndSettle();
      expect(bodies.single, {
        'topic': 'PAYMENT',
        'message': 'رقم العمولة مش مظبوط',
      });
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'a kind the service does not know leaves the usual first choice',
    (tester) async {
      final api = await signedIn('RIDER', (request) async => json({}, 404));
      await tester.pumpWidget(
        app(SupportRequestScreen(api: api, initialTopic: 'NOT_A_TOPIC')),
      );
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<ChoicePill>(find.byKey(const ValueKey('topic-OTHER')))
            .selected,
        isTrue,
      );
      await tester.tap(find.text(supportTopics['ACCOUNT']!));
      await tester.pump();
      expect(
        tester
            .widget<ChoicePill>(find.byKey(const ValueKey('topic-ACCOUNT')))
            .selected,
        isTrue,
      );
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
