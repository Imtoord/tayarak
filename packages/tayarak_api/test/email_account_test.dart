import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';

void main() {
  late List<String> calls;
  late Map<String, dynamic> signUp;
  http.Response json(Object? value, [int status = 200]) => http.Response(
    jsonEncode(value),
    status,
    headers: {'content-type': 'application/json; charset=utf-8'},
  );
  TayarakApi api({int codeStatus = 200}) {
    calls = [];
    return TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path.replaceFirst('/api/', '');
        calls.add('${request.method} $path');
        if (path.endsWith('/code')) {
          return codeStatus == 200
              ? json({
                  'challengeId': 'c1',
                  'expiresAt': '2099-01-01T00:00:00Z',
                  'resendAt': DateTime.now().toUtc().toIso8601String(),
                })
              : json({}, codeStatus);
        }
        if (path == 'auth/email/verify') return json({'ticket': 't' * 43});
        if (path == 'auth/rider/sign-up/options') {
          return json({
            'enabled': true,
            'regions': [
              {
                'id': 'r1',
                'name': 'ديروط',
                'vehicles': ['MOTORCYCLE'],
              },
            ],
          });
        }
        if (path == 'auth/rider/sign-up') {
          signUp = jsonDecode(request.body) as Map<String, dynamic>;
          return json({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          }, 201);
        }
        if (path == 'auth/email/recovery') return http.Response('', 204);
        return json({'id': 'u1', 'displayName': 'كابتن', 'role': 'RIDER'});
      }),
    );
  }

  Future<void> open(WidgetTester tester, TayarakApi client, VoidCallback done) {
    tester.view.physicalSize = const Size(1200, 3200);
    addTearDown(tester.view.reset);
    return tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: SignInCard(
              api: client,
              role: 'RIDER',
              onSignedIn: () async => done(),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> code(WidgetTester tester) async {
    await tester.enterText(find.byKey(const ValueKey('email')), 'a@b.com');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('code')), '123456');
    await tester.tap(find.text('تأكيد الكود'));
    await tester.pumpAndSettle();
  }

  testWidgets('a Rider makes an account by email code and is signed in', (
    tester,
  ) async {
    var done = false;
    final client = api();
    await open(tester, client, () => done = true);
    await tester.tap(find.text('حساب مندوب جديد'));
    await tester.pumpAndSettle();
    // A wrong address is stopped before anything is sent.
    await tester.enterText(find.byKey(const ValueKey('email')), 'nope');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(calls, isEmpty);
    await code(tester);
    await tester.enterText(find.byKey(const ValueKey('name')), 'كابتن تجريبي');
    await tester.enterText(find.byType(PhoneField), '01012345678');
    await tester.enterText(find.byType(PasswordField), 'جملة طويلة سهلة الحفظ');
    // The only area and its only vehicle are chosen already.
    expect(find.text('ديروط'), findsOneWidget);
    expect(find.text('موتوسيكل'), findsOneWidget);
    await tester.tap(find.text('إنشاء الحساب'));
    await tester.pumpAndSettle();
    expect(signUp, {
      'ticket': 't' * 43,
      'displayName': 'كابتن تجريبي',
      'phone': '+201012345678',
      'regionId': 'r1',
      'vehicleType': 'MOTORCYCLE',
      'password': 'جملة طويلة سهلة الحفظ',
    });
    expect(done, isTrue);
    expect(client.authenticated, isTrue);
  });

  testWidgets('a forgotten password goes by email and comes back to sign in', (
    tester,
  ) async {
    var done = false;
    final client = api();
    await open(tester, client, () => done = true);
    await tester.tap(find.text('نسيت كلمة المرور'));
    await tester.pumpAndSettle();
    await code(tester);
    await tester.enterText(find.byType(PasswordField), 'جملة طويلة سهلة الحفظ');
    await tester.tap(find.text('حفظ كلمة المرور'));
    await tester.pumpAndSettle();
    expect(calls, contains('POST auth/email/recovery/code'));
    expect(calls, contains('POST auth/email/recovery'));
    expect(done, isFalse);
    expect(find.text('تسجيل الدخول'), findsOneWidget);
  });

  testWidgets('while email is off the screen says whom to ask', (tester) async {
    await open(tester, api(codeStatus: 503), () {});
    await tester.tap(find.text('حساب مندوب جديد'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('email')), 'a@b.com');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(
      find.text('التسجيل بالإيميل مش متاح دلوقتي. كلّم الإدارة.'),
      findsOneWidget,
    );
  });
}
