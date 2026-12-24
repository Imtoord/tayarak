import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200, String? date]) =>
    http.Response(
      jsonEncode(body),
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'date': ?date,
      },
    );
Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler, {
  String role = 'CUSTOMER',
}) async {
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
      if (request.url.path.endsWith('me')) {
        return json({'id': 'one', 'role': role, 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic test password',
    requiredRole: role,
  );
  return api;
}

String header(DateTime at) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const months = 'JanFebMarAprMayJunJulAugSepOctNovDec';
  String two(int value) => value.toString().padLeft(2, '0');
  return '${days[at.weekday - 1]}, ${two(at.day)} ${months.substring(at.month * 3 - 3, at.month * 3)} ${at.year} ${two(at.hour)}:${two(at.minute)}:${two(at.second)} GMT';
}

void main() {
  test('a wrong password is not called an ended session', () async {
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((_) async => json({}, 401)),
    );
    await expectLater(
      api.login('+10000000000', 'wrong password', requiredRole: 'CUSTOMER'),
      throwsA(
        isA<ApiException>().having(
          (e) => e.message,
          'message',
          'رقم الموبايل أو كلمة المرور غلط.',
        ),
      ),
    );
  });

  test('a busy service says that nothing was saved, whatever was asked for', () async {
    const answers = [
      'Busy; try again',
      'Too many people are ordering this now; retry shortly',
      'The server is busy and nothing was saved; try again with the same idempotency key',
    ];
    for (final answer in answers) {
      final api = await signedIn(
        (_) async => json({'statusCode': 429, 'message': answer}, 429),
        role: 'RIDER',
      );
      addTearDown(api.close);
      for (final (what, call) in <(String, Future<Object?> Function())>[
        ('a write', () => api.livePayShop('v1', 100, key: 'k1')),
        // This step has its own words for 429, about a code that was sent a moment ago.
        (
          'a code',
          () => api.sendEmailCode('a@b.com', recovery: true, rider: true),
        ),
        ('a photo', () async => api.submitRiderPhoto(const [1], 'k2')),
      ]) {
        await expectLater(
          call(),
          throwsA(
            isA<ApiException>()
                .having((e) => e.status, 'status', 429)
                .having(
                  (e) => e.message,
                  'message',
                  'السيرفر مشغول دلوقتي ومفيش حاجة اتسجلت. جرّب تاني بعد شوية.',
                ),
          ),
          reason: '$what: $answer',
        );
      }
    }
    // Another 429 keeps its words.
    final api = await signedIn(
      (_) async => json({'statusCode': 429, 'message': 'Slow down'}, 429),
      role: 'RIDER',
    );
    addTearDown(api.close);
    for (final call in [
      () => api.livePayShop('v1', 100, key: 'k1'),
      () => api.submitRiderPhoto(const [1], 'k2'),
    ]) {
      await expectLater(
        call(),
        throwsA(
          isA<ApiException>().having(
            (e) => e.message,
            'message',
            'محاولات كتير. استنى شوية وجرب تاني.',
          ),
        ),
      );
    }
  });

  test(
    'a phone set an hour ahead still signs in and stays signed in',
    () async {
      // The access token lives 15 minutes, so by this phone's clock it is over before it is read.
      final now = DateTime.now().toUtc().subtract(const Duration(hours: 1));
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient(
          (request) async => request.url.path.endsWith('login')
              ? json(
                  {
                    'accessToken': 'A' * 43,
                    'expiresAt': now
                        .add(const Duration(minutes: 15))
                        .toIso8601String(),
                  },
                  200,
                  header(now),
                )
              : json(
                  {'id': 'one', 'role': 'CUSTOMER', 'displayName': 'تجريبي'},
                  200,
                  header(now),
                ),
        ),
      );
      await api.login(
        '+201012345678',
        'any password',
        requiredRole: 'CUSTOMER',
      );
      expect(api.authenticated, isTrue);
      // The offset is kept for the whole app: put the right time back for the tests after this one.
      final right = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient(
          (_) async => json([], 200, header(DateTime.now().toUtc())),
        ),
      );
      await right.googleClientId();
    },
  );

  test('offers expire by the service clock when the phone is wrong', () async {
    var offset = const Duration(minutes: 20);
    final api = await signedIn(
      (_) async =>
          json([], 200, header(DateTime.now().toUtc().subtract(offset))),
    );
    addTearDown(api.close);
    await api.regions();
    final offer = RiderOffer.fromJson({
      'id': 'offer',
      'job': {'orderId': 'order'},
      'expiresAt': DateTime.now()
          .toUtc()
          .subtract(const Duration(minutes: 17))
          .toIso8601String(),
    });
    expect(offer.remainingSeconds, inInclusiveRange(175, 182));
    offset = Duration.zero;
    await api.regions();
    expect(offer.remainingSeconds, 0);
  });

  test('order days follow Cairo through both clock changes', () {
    expect(cairoDay(DateTime.utc(2026, 1, 31, 22)), '1 فبراير 2026');
    expect(cairoDay(DateTime.utc(2026, 4, 23, 21, 59)), '23 أبريل 2026');
    expect(cairoDay(DateTime.utc(2026, 7, 31, 21)), '1 أغسطس 2026');
    expect(cairoDay(DateTime.utc(2026, 10, 29, 20, 59)), '29 أكتوبر 2026');
    expect(cairoDay(DateTime.utc(2026, 12, 2, 21, 59)), '2 ديسمبر 2026');
  });

  testWidgets(
    'a refused chat message can be edited, and copied amounts are cleaned',
    (tester) async {
      final sent = <String>[];
      final api = await signedIn((request) async {
        if (request.method == 'POST') {
          sent.add(jsonDecode(request.body)['text'] as String);
          return sent.length == 1 ? json({}, 400) : json({'id': 'm'});
        }
        return json({
          'items': <Object>[],
          'closed': false,
          'isSandbox': true,
          'nextBefore': null,
          'unreadCount': 0,
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          home: ChatScreen(
            api: api,
            orderId: 'order',
            channel: 'rider',
            title: 'محادثة',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'معايا ${egp(5000)}');
      await tester.pump();
      await tester.tap(find.byTooltip('إرسال'));
      await tester.pumpAndSettle();
      expect(sent.single, 'معايا 50.00 ج.م');
      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.enabled, isTrue);
      await tester.enterText(find.byType(TextField), 'تمام');
      await tester.pump();
      await tester.tap(find.byTooltip('إرسال'));
      await tester.pumpAndSettle();
      expect(sent.last, 'تمام');
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('a lost connection offers a retry instead of hiding delivery', (
    tester,
  ) async {
    var calls = 0;
    final api = await signedIn((_) async {
      calls++;
      return calls == 1 ? json({}, 500) : json({}, 404);
    }, role: 'RIDER');
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: DeliveryEntry(api: api, orderId: 'order'),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.text('إعادة المحاولة'), findsOneWidget);
    await tester.tap(find.text('إعادة المحاولة'));
    await tester.pump();
    await tester.pump();
    // Now the service says that it is switched off, so nothing is shown.
    expect(find.text('إعادة المحاولة'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
