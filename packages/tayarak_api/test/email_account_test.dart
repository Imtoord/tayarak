import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

void main() {
  late List<String> calls;
  late Map<String, dynamic> signUp;
  final bodies = <String, Map<String, dynamic>>{};
  http.Response json(Object? value, [int status = 200]) => http.Response(
    jsonEncode(value),
    status,
    headers: {'content-type': 'application/json; charset=utf-8'},
  );
  TayarakApi api({int codeStatus = 200, String role = 'RIDER'}) {
    calls = [];
    return TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path.replaceFirst('/api/', '');
        calls.add('${request.method} $path');
        if (request.body.isNotEmpty) {
          bodies[path] = jsonDecode(request.body) as Map<String, dynamic>;
        }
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
        if (path == 'auth/rider/sign-up' || path == 'auth/customer/sign-up') {
          signUp = jsonDecode(request.body) as Map<String, dynamic>;
          return json({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          }, 201);
        }
        if (path == 'auth/email/recovery') return http.Response('', 204);
        return json({'id': 'u1', 'displayName': 'كابتن', 'role': role});
      }),
    );
  }

  Future<void> open(
    WidgetTester tester,
    TayarakApi client,
    VoidCallback done, {
    String role = 'RIDER',
  }) {
    tester.view.physicalSize = const Size(1200, 3200);
    addTearDown(tester.view.reset);
    return tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: SignInCard(
              api: client,
              role: role,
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

  testWidgets(
    'a customer makes an account by email code and may order at once',
    (tester) async {
      var done = false;
      final client = api(role: 'CUSTOMER');
      await open(tester, client, () => done = true, role: 'CUSTOMER');
      // One that staff made is still activated with their code.
      expect(find.text('معايا كود تفعيل'), findsOneWidget);
      await tester.tap(find.text('حساب جديد'));
      await tester.pumpAndSettle();
      await code(tester);
      expect(find.text('المركبة'), findsNothing);
      expect(find.text('المنطقة'), findsNothing);
      await tester.enterText(find.byKey(const ValueKey('name')), ' نهى ');
      await tester.enterText(find.byType(PhoneField), '٠١٠١٢٣٤٥٦٧٨');
      await tester.enterText(
        find.byType(PasswordField),
        'جملة طويلة سهلة الحفظ',
      );
      await tester.tap(find.text('إنشاء الحساب'));
      await tester.pumpAndSettle();
      expect(calls, contains('POST auth/customer/sign-up/code'));
      expect(calls.any((call) => call.contains('rider')), isFalse);
      expect(signUp, {
        'ticket': 't' * 43,
        'displayName': 'نهى',
        'phone': '+201012345678',
        'password': 'جملة طويلة سهلة الحفظ',
      });
      expect(done, isTrue);
      expect(client.authenticated, isTrue);
    },
  );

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
    // One email may hold a Rider and a customer account: the Rider app says it is the Rider's.
    expect(bodies['auth/email/recovery/code']?['role'], 'RIDER');
    expect(bodies['auth/email/recovery']?['role'], 'RIDER');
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

  testWidgets(
    'the three steps are counted, the code is six boxes, and the email can be changed',
    (tester) async {
      final client = api(role: 'CUSTOMER');
      await open(tester, client, () {}, role: 'CUSTOMER');
      await tester.tap(find.text('حساب جديد'));
      await tester.pumpAndSettle();
      expect(find.text('الخطوة 1 من 3'), findsOneWidget);
      expect(tester.widget<ProgressBars>(find.byType(ProgressBars)).done, 1);
      await tester.enterText(find.byKey(const ValueKey('email')), 'a@b.com');
      await tester.tap(find.text('إرسال الكود'));
      await tester.pumpAndSettle();
      expect(find.text('الخطوة 2 من 3'), findsOneWidget);
      expect(find.text('اكتب الكود'), findsOneWidget);
      expect(tester.widget<CodeBoxes>(find.byType(CodeBoxes)).length, 6);
      // Fewer than six digits is refused here; nothing is sent.
      final sent = calls.length;
      await tester.enterText(find.byKey(const ValueKey('code')), '12a3');
      await tester.tap(find.text('تأكيد الكود'));
      await tester.pumpAndSettle();
      expect(find.text('الكود 6 أرقام'), findsOneWidget);
      expect(calls, hasLength(sent));
      // The wait is over in this fixture, so a new code may be asked for.
      await tester.tap(find.text('ابعت كود جديد'));
      await tester.pumpAndSettle();
      expect(calls.last, 'POST auth/customer/sign-up/code');
      expect(calls, hasLength(sent + 1));
      await tester.tap(find.text('تغيير الإيميل'));
      await tester.pumpAndSettle();
      expect(find.text('الخطوة 1 من 3'), findsOneWidget);
      await code(tester);
      expect(find.text('الخطوة 3 من 3'), findsOneWidget);
      expect(tester.widget<ProgressBars>(find.byType(ProgressBars)).done, 3);
      expect(find.text('إنشاء الحساب'), findsOneWidget);
    },
  );
}
