import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/l10n.dart';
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
  TayarakApi api({
    int codeStatus = 200,
    String? codeRefusal,
    String role = 'RIDER',
    Map<String, dynamic>? recovered,
    bool signsIn = false,
    int joinStatus = 201,
    bool Function()? codeWrong,
  }) {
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
              : json({'message': ?codeRefusal}, codeStatus);
        }
        if (path == 'auth/email/verify') {
          return codeWrong?.call() ?? false
              ? json({'message': 'Invalid or expired code'}, 400)
              : json({'ticket': 't' * 43});
        }
        if (path == 'auth/login') {
          return signsIn
              ? json({
                  'accessToken': 'A' * 43,
                  'expiresAt': DateTime.now()
                      .add(const Duration(hours: 1))
                      .toIso8601String(),
                })
              : json({'message': 'Invalid credentials'}, 401);
        }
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
          if (joinStatus != 201) return json({}, joinStatus);
          return json({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          }, 201);
        }
        if (path == 'auth/email/recovery') {
          if (recovered != null) return json(recovered);
          // The service before 23 December 2026: strict about fields, and no session after a recovery.
          return bodies[path]!.keys.any(
                (key) => !['ticket', 'password', 'role'].contains(key),
              )
              ? json({'message': 'Unknown field'}, 400)
              : http.Response('', 204);
        }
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

  for (final typed in ['', 'a@b.com']) {
    testWidgets(
      'a Rider makes an account on one page, with no code (${typed.isEmpty ? 'no email' : 'with an email'})',
      (tester) async {
        var done = false;
        final client = api();
        await open(tester, client, () => done = true);
        // Riders sign up alone: the code staff give is not asked for in this app.
        expect(find.text('معايا كود تفعيل'), findsNothing);
        await tester.tap(find.text('سجّل كمندوب'));
        await tester.pumpAndSettle();
        expect(find.textContaining('خلال 24 ساعة'), findsOneWidget);
        expect(find.text('إرسال الكود'), findsNothing);
        expect(find.byType(AccountSteps), findsNothing);
        await tester.enterText(
          find.byKey(const ValueKey('name')),
          'كابتن تجريبي',
        );
        await tester.enterText(find.byType(PhoneField), '01012345678');
        await tester.enterText(
          find.byType(PasswordField),
          'جملة طويلة سهلة الحفظ',
        );
        // The only area and its only vehicle are chosen already.
        expect(find.text('ديروط'), findsOneWidget);
        expect(find.text('موتوسيكل'), findsOneWidget);
        // A wrong address is stopped before anything is sent.
        await tester.enterText(find.byKey(const ValueKey('email')), 'nope');
        await tester.tap(find.text('إنشاء الحساب'));
        await tester.pumpAndSettle();
        expect(calls.where((call) => call.startsWith('POST')), isEmpty);
        await tester.enterText(find.byKey(const ValueKey('email')), typed);
        await tester.tap(find.text('إنشاء الحساب'));
        await tester.pumpAndSettle();
        expect(calls.any((call) => call.endsWith('/code')), isFalse);
        expect(signUp, {
          if (typed.isNotEmpty) 'email': typed,
          'displayName': 'كابتن تجريبي',
          'phone': '+201012345678',
          'regionId': 'r1',
          'vehicleType': 'MOTORCYCLE',
          'password': 'جملة طويلة سهلة الحفظ',
        });
        expect(done, isTrue);
        expect(client.authenticated, isTrue);
      },
    );
  }

  testWidgets(
    'a Rider whose sign-up answer was lost is signed in by the number',
    (tester) async {
      var done = false, tries = 0;
      final client = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          final path = request.url.path.replaceFirst('/api/', '');
          if (request.body.isNotEmpty) {
            bodies[path] = jsonDecode(request.body) as Map<String, dynamic>;
          }
          if (path == 'auth/rider/sign-up/options') {
            return json({
              'enabled': false,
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
            if (tries++ == 0) throw http.ClientException('Connection closed');
            return json({'message': 'taken'}, 409);
          }
          if (path == 'auth/login') {
            return json({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          return json({'id': 'u1', 'displayName': 'كابتن', 'role': 'RIDER'});
        }),
      );
      await open(tester, client, () => done = true);
      await tester.tap(find.text('سجّل كمندوب'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('name')), 'كابتن');
      await tester.enterText(find.byType(PhoneField), '01012345678');
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await tester.tap(find.text('إنشاء الحساب'));
      await tester.pumpAndSettle();
      expect(done, isFalse);
      await tester.tap(find.text('إنشاء الحساب'));
      await tester.pumpAndSettle();
      expect(bodies['auth/login']?['phone'], '+201012345678');
      expect(done, isTrue);
    },
  );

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

  testWidgets(
    'a new password signs in at once and says which number the account uses',
    (tester) async {
      var done = false;
      final client = api(
        recovered: {
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
          'phone': '+201012345678',
        },
      );
      await open(tester, client, () => done = true);
      await tester.tap(find.text('نسيتها؟'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('email')), 'a@b.com');
      await tester.tap(find.text('إرسال الكود'));
      await tester.pumpAndSettle();
      // The service does not say whether the address has an account, so neither does the screen.
      expect(find.textContaining('لو إيميلك عليه حساب'), findsOneWidget);
      // An Arabic keyboard types Arabic digits.
      await tester.enterText(find.byKey(const ValueKey('code')), '١٢٣٤٥٦');
      await tester.tap(find.text('تأكيد الكود'));
      await tester.pumpAndSettle();
      expect(bodies['auth/email/verify']?['code'], '123456');
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await tester.tap(find.text('حفظ كلمة المرور'));
      await tester.pumpAndSettle();
      expect(bodies['auth/email/recovery']?['signIn'], isTrue);
      expect(done, isTrue);
      expect(client.authenticated, isTrue);
      expect(find.textContaining('\u206601012345678\u2069'), findsOneWidget);
    },
  );

  testWidgets(
    'a person who is not sure of the number signs in with the email',
    (tester) async {
      var done = false;
      await open(tester, api(), () => done = true);
      await tester.enterText(find.byType(PhoneField), '01099999999');
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await tester.tap(find.text('تسجيل الدخول'));
      await tester.pumpAndSettle();
      expect(find.textContaining('اختار «الدخول بالإيميل»'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());

      final client = api(signsIn: true);
      await open(tester, client, () => done = true);
      await tester.tap(find.text('الدخول بالإيميل'));
      await tester.pumpAndSettle();
      expect(find.byType(PhoneField), findsNothing);
      await tester.enterText(find.byType(EmailField), 'nope');
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await tester.tap(find.text('تسجيل الدخول'));
      await tester.pumpAndSettle();
      expect(calls, isNot(contains('POST auth/login')));
      await tester.enterText(find.byType(EmailField), ' Me@b.com ');
      await tester.tap(find.text('تسجيل الدخول'));
      await tester.pumpAndSettle();
      // One email may hold a customer and a Rider account: the app says which.
      expect(bodies['auth/login'], {
        'email': 'Me@b.com',
        'password': 'جملة سهلة الحفظ',
        'role': 'RIDER',
      });
      expect(done, isTrue);
    },
  );

  for (final recovery in [false, true]) {
    testWidgets("the keyboard's own key goes on from step to step "
        '(${recovery ? 'a forgotten password' : 'a new account'})', (
      tester,
    ) async {
      var done = false;
      final client = api(
        role: 'CUSTOMER',
        recovered: {
          'phone': '+201012345678',
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        },
      );
      await open(tester, client, () => done = true, role: 'CUSTOMER');
      await tester.tap(find.text(recovery ? 'نسيت كلمة المرور' : 'حساب جديد'));
      await tester.pumpAndSettle();
      Future<void> type(Finder field, String text) async {
        await tester.enterText(field, text);
        await tester.testTextInput.receiveAction(TextInputAction.done);
        await tester.pumpAndSettle();
      }

      await type(find.byKey(const ValueKey('email')), 'a@b.com');
      // Too short: the key says so, as the button does.
      await type(find.byKey(const ValueKey('code')), '123');
      expect(find.text('الكود 6 أرقام'), findsOneWidget);
      await type(find.byKey(const ValueKey('code')), '123456');
      if (!recovery) {
        await tester.enterText(find.byKey(const ValueKey('name')), 'نهى');
        await tester.enterText(find.byType(PhoneField), '01012345678');
      }
      await type(find.byType(PasswordField), 'جملة طويلة سهلة الحفظ');
      expect(client.authenticated, isTrue);
      expect(done, isTrue);
    });
  }

  // The last step was saved, its answer was lost on the way, and the code is used up: the next press is refused.
  const used = 'الخطوة دي خلص وقتها أو اتحفظت قبل كده.';
  TayarakApi afterLostAnswer(
    String role, {
    bool saved = true,
    bool lost = true,
  }) {
    calls = [];
    var tries = 0;
    return TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path.replaceFirst('/api/', '');
        calls.add('${request.method} $path');
        if (request.body.isNotEmpty) {
          bodies[path] = jsonDecode(request.body) as Map<String, dynamic>;
        }
        switch (path) {
          case 'auth/email/verify':
            return json({'ticket': 't' * 43});
          case 'auth/email/recovery' || 'auth/customer/sign-up':
            if (lost && tries++ == 0) {
              throw http.ClientException('Connection closed');
            }
            return json({'message': 'This step expired; start again'}, 400);
          case 'auth/login':
            return saved
                ? json({
                    'accessToken': 'A' * 43,
                    'expiresAt': DateTime.now()
                        .add(const Duration(hours: 1))
                        .toIso8601String(),
                  })
                : json({'message': 'Invalid credentials'}, 401);
          case 'auth/account':
            return json({
              'phone': '+201012345678',
              'displayName': 'نهى',
              'role': role,
              'sessions': <Object>[],
            });
        }
        return path.endsWith('/code')
            ? json({
                'challengeId': 'c1',
                'expiresAt': '2099-01-01T00:00:00Z',
                'resendAt': DateTime.now().toUtc().toIso8601String(),
              })
            : json({'id': 'u1', 'displayName': 'نهى', 'role': role});
      }),
    );
  }

  Future<void> save(WidgetTester tester, String label) async {
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  for (final role in ['CUSTOMER', 'RIDER']) {
    testWidgets(
      'a new password whose answer was lost opens the account at the next press ($role)',
      (tester) async {
        var done = false;
        final client = afterLostAnswer(role);
        await open(tester, client, () => done = true, role: role);
        await save(tester, role == 'RIDER' ? 'نسيتها؟' : 'نسيت كلمة المرور');
        await code(tester);
        await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
        await save(tester, 'حفظ كلمة المرور');
        expect(done, isFalse);
        expect(calls, isNot(contains('POST auth/login')));
        await save(tester, 'حفظ كلمة المرور');
        expect(bodies['auth/login'], {
          'email': 'a@b.com',
          'password': 'جملة سهلة الحفظ',
          'role': role,
        });
        expect(done, isTrue);
        expect(client.authenticated, isTrue);
        expect(find.textContaining('\u206601012345678\u2069'), findsOneWidget);
      },
    );
  }

  testWidgets(
    'a new account whose answer was lost is opened at the next press',
    (tester) async {
      var done = false;
      final client = afterLostAnswer('CUSTOMER');
      await open(tester, client, () => done = true, role: 'CUSTOMER');
      await save(tester, 'حساب جديد');
      await code(tester);
      await tester.enterText(find.byKey(const ValueKey('name')), 'نهى');
      await tester.enterText(find.byType(PhoneField), '01012345678');
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await save(tester, 'إنشاء الحساب');
      expect(done, isFalse);
      await save(tester, 'إنشاء الحساب');
      expect(done, isTrue);
      expect(client.authenticated, isTrue);
    },
  );

  for (final (lost, name) in [
    (true, 'a password that opens nothing after a lost answer'),
    (false, 'a step that ran out of time'),
  ]) {
    testWidgets('$name keeps the words that say what to do', (tester) async {
      var done = false;
      final client = afterLostAnswer('CUSTOMER', saved: false, lost: lost);
      await open(tester, client, () => done = true, role: 'CUSTOMER');
      await save(tester, 'نسيت كلمة المرور');
      await code(tester);
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await save(tester, 'حفظ كلمة المرور');
      if (lost) await save(tester, 'حفظ كلمة المرور');
      expect(find.textContaining(used), findsOneWidget);
      expect(find.text('حفظ كلمة المرور'), findsOneWidget);
      // Nobody is signed in on a guess: only a try whose answer was lost may have been saved.
      expect(calls.contains('POST auth/login'), lost);
      expect(done, isFalse);
    });
  }

  testWidgets('an older service sends the person back to sign in by hand', (
    tester,
  ) async {
    var done = false;
    final client = api();
    await open(tester, client, () => done = true);
    await tester.tap(find.text('نسيتها؟'));
    await tester.pumpAndSettle();
    await code(tester);
    // A space pasted along is caught here: it would be saved and never typed again.
    await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ ');
    await tester.tap(find.text('حفظ كلمة المرور'));
    await tester.pumpAndSettle();
    expect(find.textContaining('مسافة في الأول أو الآخر'), findsOneWidget);
    expect(calls, isNot(contains('POST auth/email/recovery')));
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
    await open(
      tester,
      api(codeStatus: 503, role: 'CUSTOMER'),
      () {},
      role: 'CUSTOMER',
    );
    await tester.tap(find.text('حساب جديد'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('email')), 'a@b.com');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(
      find.text('التسجيل بالإيميل مش متاح دلوقتي. كلّم الإدارة.'),
      findsOneWidget,
    );
  });

  for (final role in ['CUSTOMER', 'RIDER']) {
    testWidgets(
      'a refused step says why over its button, also with the keyboard open ($role)',
      (tester) async {
        final words = tester.ensureSemantics();
        var client = api(codeStatus: 429, role: role);
        Future<void> start() async {
          await tester.pumpWidget(const SizedBox());
          await open(tester, client, () {}, role: role);
          await tester.tap(
            find.text(role == 'RIDER' ? 'سجّل كمندوب' : 'حساب جديد'),
          );
          await tester.pumpAndSettle();
        }

        // A phone of 360 x 800 with its keyboard open.
        void small() => tester.view
          ..physicalSize = const Size(360, 800)
          ..devicePixelRatio = 1
          ..viewInsets = const FakeViewPadding(bottom: 300);

        Future<void> refused(String button, String reason) async {
          final press = find.widgetWithText(FilledButton, button);
          await tester.tap(press);
          await tester.pumpAndSettle();
          expect(find.text(reason), findsOneWidget);
          expect(find.text(reason).hitTestable(), findsOneWidget);
          expect(
            tester.getRect(find.text(reason)).bottom,
            lessThanOrEqualTo(tester.getRect(press).top),
          );
          // Announced, as every notice is.
          expect(
            tester.getSemantics(find.text(reason)),
            matchesSemantics(label: reason, isLiveRegion: true),
          );
        }

        final rider = role == 'RIDER';
        if (!rider) {
          await start();
          small();
          await tester.enterText(
            find.byKey(const ValueKey('email')),
            'a@b.com',
          );
          await tester.pumpAndSettle();
          await refused(
            'إرسال الكود',
            'اتبعت كود قريب. استنى دقيقة وجرّب تاني.',
          );
          tester.view.reset();
        }
        client = api(role: role, joinStatus: 409);
        await start();
        if (!rider) await code(tester);
        small();
        await tester.enterText(find.byKey(const ValueKey('name')), 'نهى');
        await tester.enterText(find.byType(PhoneField), '01012345678');
        await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
        await tester.pumpAndSettle();
        await refused(
          'إنشاء الحساب',
          rider
              ? 'الرقم ده عليه حساب. سجّل دخولك.'
              : 'الرقم أو الإيميل ده عليه حساب. سجّل دخولك.',
        );
        words.dispose();
      },
    );
  }

  testWidgets(
    'a refused code says why: this mailbox, this network, or a wait',
    (tester) async {
      for (final (answer, text) in [
        (
          'Too many codes from this address; try again later',
          'فيه أكواد كتير اتطلبت من نفس الشبكة. جرّب من بيانات الموبايل، أو بعد ساعة.',
        ),
        (
          'Too many codes this hour; try again later',
          'طلبت أكواد كتير. جرّب بعد ساعة.',
        ),
        (
          'Wait before asking for another code',
          'اتبعت كود قريب. استنى دقيقة وجرّب تاني.',
        ),
      ]) {
        await tester.pumpWidget(const SizedBox());
        await open(
          tester,
          api(codeStatus: 429, codeRefusal: answer),
          () {},
          role: 'CUSTOMER',
        );
        await tester.tap(find.text('حساب جديد'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byKey(const ValueKey('email')), 'a@b.com');
        await tester.tap(find.text('إرسال الكود'));
        await tester.pumpAndSettle();
        expect(find.text(text), findsOneWidget, reason: answer);
      }
    },
  );

  testWidgets('a wrong code is not told any more once the email is changed', (
    tester,
  ) async {
    var wrong = true;
    await open(
      tester,
      api(role: 'CUSTOMER', codeWrong: () => wrong),
      () {},
      role: 'CUSTOMER',
    );
    await tester.tap(find.text('حساب جديد'));
    await tester.pumpAndSettle();
    await code(tester);
    expect(find.text('الكود غلط أو خلص وقته.'), findsOneWidget);
    await tester.tap(find.text('تغيير الإيميل'));
    await tester.pumpAndSettle();
    expect(find.text('إرسال الكود'), findsOneWidget);
    expect(find.text('الكود غلط أو خلص وقته.'), findsNothing);
    wrong = false;
    await code(tester);
    expect(find.text('الخطوة 3 من 3'), findsOneWidget);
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

  for (final language in AppLanguage.values) {
    testWidgets(
      'the account screens fit a 320 px phone with text at 200% ($language)',
      (tester) async {
        appLanguage.value = language;
        addTearDown(() => appLanguage.value = AppLanguage.ar);
        tester.view
          ..physicalSize = const Size(320, 568)
          ..devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        // A line that is too wide for the screen fails the test by itself.
        Future<void> show(Widget screen) async {
          await tester.pumpWidget(const SizedBox());
          await tester.pumpWidget(
            MaterialApp(
              theme: tayarakTheme(),
              builder: (context, page) => MediaQuery(
                data: MediaQuery.of(context)
                    .copyWith(textScaler: const TextScaler.linear(2)),
                child: Directionality(
                  textDirection: appTextDirection,
                  child: page!,
                ),
              ),
              home: Scaffold(body: screen),
            ),
          );
          await tester.pumpAndSettle();
        }

        Future<void> press(Finder button) async {
          await tester.ensureVisible(button);
          await tester.pumpAndSettle();
          expect(button.hitTestable(), findsOneWidget);
          await tester.tap(button);
          await tester.pumpAndSettle();
        }

        for (final role in ['CUSTOMER', 'RIDER']) {
          for (final recovery in [false, true]) {
            final client = api(role: role);
            await show(
              SingleChildScrollView(
                child: SignInCard(
                  api: client,
                  role: role,
                  onSignedIn: () async {},
                ),
              ),
            );
            await press(
              find.text(
                recovery
                    ? role == 'RIDER'
                          ? tr('نسيتها؟')
                          : tr('نسيت كلمة المرور')
                    : role == 'RIDER'
                    ? tr('سجّل كمندوب')
                    : tr('حساب جديد'),
              ),
            );
            if (role == 'RIDER' && !recovery) {
              await tester.ensureVisible(find.byType(PasswordField));
              await tester.pumpAndSettle();
              expect(
                find.text(tr('إنشاء الحساب')).hitTestable(),
                findsOneWidget,
              );
              continue;
            }
            await tester.enterText(
              find.byKey(const ValueKey('email')),
              'a@b.com',
            );
            await press(find.text(tr('إرسال الكود')));
            final code = find.byKey(const ValueKey('code'));
            await tester.enterText(code, '888888');
            await tester.pumpAndSettle();
            final typed = tester.state<EditableTextState>(
              find.descendant(of: code, matching: find.byType(EditableText)),
            );
            expect(
              typed.renderEditable.maxScrollExtent,
              0,
              reason: 'all six digits show at once',
            );
            await press(find.text(tr('تأكيد الكود')));
            await tester.ensureVisible(find.byType(PasswordField));
            await tester.pumpAndSettle();
            expect(
              find
                  .text(recovery ? tr('حفظ كلمة المرور') : tr('إنشاء الحساب'))
                  .hitTestable(),
              findsOneWidget,
            );
          }
        }
      },
    );
  }
}
