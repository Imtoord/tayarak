import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/google_account.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'english_check.dart';

class _Google implements GoogleAccounts {
  _Google(this.answer);
  final String? answer;
  final asked = <String>[];
  @override
  bool get available => true;
  @override
  Future<String?> token(String serverClientId) async {
    asked.add(serverClientId);
    return answer;
  }
}

const client = '1-web.apps.googleusercontent.com';

void main() {
  group('asking the phone for an account', () {
    // Each entry is what one press gets from Android; null is an account.
    Future<(Object, int)> ask(List<GoogleSignInExceptionCode?> answers) async {
      var asked = 0;
      try {
        final account = await askTwice(() async {
          final code = answers[asked++];
          if (code != null) throw GoogleSignInException(code: code);
          return 'account';
        });
        return (account, asked);
      } on GoogleSignInException catch (e) {
        return (e.code, asked);
      }
    }

    test('a slow first answer is asked again, once', () async {
      const slow = GoogleSignInExceptionCode.unknownError;
      const cut = GoogleSignInExceptionCode.interrupted;
      expect(await ask([null]), ('account', 1));
      expect(await ask([slow, null]), ('account', 2));
      expect(await ask([cut, null]), ('account', 2));
      expect(await ask([slow, slow, null]), (slow, 2));
    });

    test('a closed list or a wrong set-up is not asked again', () async {
      for (final code in [
        GoogleSignInExceptionCode.canceled,
        GoogleSignInExceptionCode.clientConfigurationError,
        GoogleSignInExceptionCode.providerConfigurationError,
        GoogleSignInExceptionCode.uiUnavailable,
      ]) {
        expect(await ask([code, null]), (code, 1));
      }
    });
  });

  late List<String> calls;
  late Map<String, Json> bodies;
  // How many of the next requests for a code find the Google token too old.
  late int expired;
  final real = GoogleAccounts.device;
  tearDown(() => GoogleAccounts.device = real);

  http.Response json(Object? value, [int status = 200]) => http.Response(
    jsonEncode(value),
    status,
    headers: {'content-type': 'application/json; charset=utf-8'},
  );
  Json session() => {
    'accessToken': 'A' * 43,
    'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String(),
  };
  TayarakApi api({
    required String role,
    Json? google,
    int googleStatus = 200,
    bool enabled = true,
    int loginStatus = 200,
    bool hasPassword = false,
    SessionStore? store,
    Json? verified,
    Json loginBody = const {},
    int expiredCodes = 0,
  }) {
    expired = expiredCodes;
    calls = [];
    bodies = {};
    return TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      store: store,
      transport: MockClient((request) async {
        final path = request.url.path.replaceFirst('/api/', '');
        calls.add('${request.method} $path');
        if (request.body.isNotEmpty) {
          bodies[path] = jsonDecode(request.body) as Json;
        }
        return switch (path) {
          'auth/google/options' => json({
            'enabled': enabled,
            'clientId': enabled ? client : null,
          }),
          'auth/google' => json(google ?? {}, googleStatus),
          'auth/google/code' =>
            expired-- > 0
                ? json({}, 401)
                : json({
                    'challengeId': 'c1',
                    'resendAt': DateTime.now().toUtc().toIso8601String(),
                  }),
          'auth/google/verify' => json(verified ?? {}),
          'auth/refresh' => json({}, 401),
          'auth/login' => json(
            loginStatus == 200 ? session() : loginBody,
            loginStatus,
          ),
          'auth/customer/sign-up' ||
          'auth/rider/sign-up' => json(session(), 201),
          'auth/rider/sign-up/options' => json({
            'regions': [
              {
                'id': 'r1',
                'name': 'ديروط',
                'vehicles': ['MOTORCYCLE'],
              },
            ],
          }),
          'auth/password' || 'auth/account/deletion' => http.Response('', 204),
          'auth/logout' => http.Response('', 204),
          'auth/account' => json({
            'phone': '+201012345678',
            'displayName': 'نهى',
            'role': role,
            'google': true,
            'hasPassword': hasPassword,
            'sessions': <Json>[],
          }),
          _ => json({'id': 'u1', 'displayName': 'نهى', 'role': role}),
        };
      }),
    );
  }

  Future<void> open(
    WidgetTester tester,
    TayarakApi api,
    String role, {
    VoidCallback? done,
  }) async {
    tester.view.physicalSize = const Size(1200, 3200);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: SignInCard(
              api: api,
              role: role,
              onSignedIn: () async => done?.call(),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  final button = find.byKey(const ValueKey('google'));
  Json newAccount() => {
    'next': 'SIGN_UP',
    'ticket': 't' * 43,
    'email': 'noha@gmail.com',
    'name': 'نهى تجريبية',
  };

  testWidgets('the button shows only while the service has Google on', (
    tester,
  ) async {
    await open(tester, api(role: 'CUSTOMER', enabled: false), 'CUSTOMER');
    expect(button, findsNothing);
    expect(find.text('أو'), findsNothing);
    for (final role in ['CUSTOMER', 'RIDER']) {
      await tester.pumpWidget(const SizedBox());
      await open(tester, api(role: role), role);
      expect(button, findsOneWidget);
      expect(
        find.descendant(of: button, matching: find.text('كمّل بحساب Google')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: button,
          matching: find.byWidgetPredicate(
            (w) => w is CustomPaint && w.painter is GoogleLogoPainter,
          ),
        ),
        findsOneWidget,
      );
      expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
    }
  });

  testWidgets(
    'a known Google account signs in with one tap and stays signed in',
    (tester) async {
      final google = GoogleAccounts.device = _Google('id-token');
      var done = false;
      final service = api(
        role: 'CUSTOMER',
        store: MemorySessionStore(),
        google: {'next': 'SIGNED_IN', ...session(), 'refreshToken': 'R' * 43},
      );
      await open(tester, service, 'CUSTOMER', done: () => done = true);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(google.asked, [client]);
      expect(bodies['auth/google'], {
        'idToken': 'id-token',
        'role': 'CUSTOMER',
        'keepSignedIn': true,
      });
      expect(done, isTrue);
      expect(service.authenticated, isTrue);
      expect(await service.store!.read(), 'R' * 43);
    },
  );

  testWidgets('a new customer fills in only the phone, with no password', (
    tester,
  ) async {
    GoogleAccounts.device = _Google('id-token');
    var done = false;
    final service = api(role: 'CUSTOMER', google: newAccount());
    await open(tester, service, 'CUSTOMER', done: () => done = true);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.textContaining('noha@gmail.com'), findsOneWidget);
    expect(find.byType(PasswordField), findsNothing);
    expect(find.text('نهى تجريبية'), findsOneWidget);
    await tester.enterText(find.byType(PhoneField), '01012345678');
    await tester.tap(find.text('إنشاء الحساب'));
    await tester.pumpAndSettle();
    expect(bodies['auth/customer/sign-up'], {
      'ticket': 't' * 43,
      'displayName': 'نهى تجريبية',
      'phone': '+201012345678',
    });
    expect(done, isTrue);
    expect(service.authenticated, isTrue);
  });

  for (final from in ['sign in', 'the sign-up screen']) {
    testWidgets('a new Rider picks the area and vehicle, from $from', (
      tester,
    ) async {
      GoogleAccounts.device = _Google('id-token');
      var done = false;
      await open(
        tester,
        api(role: 'RIDER', google: newAccount()),
        'RIDER',
        done: () => done = true,
      );
      if (from != 'sign in') {
        await tester.tap(find.text('حساب مندوب جديد'));
        await tester.pumpAndSettle();
      }
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.text('ديروط'), findsOneWidget);
      expect(find.text('موتوسيكل'), findsOneWidget);
      await tester.enterText(find.byType(PhoneField), '01012345678');
      await tester.tap(find.text('إنشاء الحساب'));
      await tester.pumpAndSettle();
      expect(bodies['auth/google']?['role'], 'RIDER');
      expect(bodies['auth/rider/sign-up'], {
        'ticket': 't' * 43,
        'displayName': 'نهى تجريبية',
        'phone': '+201012345678',
        'regionId': 'r1',
        'vehicleType': 'MOTORCYCLE',
      });
      expect(done, isTrue);
    });
  }

  testWidgets(
    'closing the account list changes nothing, and a refusal is said',
    (tester) async {
      GoogleAccounts.device = _Google(null);
      await open(tester, api(role: 'CUSTOMER'), 'CUSTOMER');
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(calls, isNot(contains('POST auth/google')));
      expect(find.byType(Notice), findsNothing);
      for (final (status, says) in [
        (401, 'جوجل ما أكدش الحساب. جرّب تاني.'),
        (403, 'الحساب ده مقفول. كلّم خدمة العملاء.'),
        (409, 'مينفعش تدخل بحساب جوجل ده. ادخل برقم موبايلك وكلمة المرور.'),
      ]) {
        GoogleAccounts.device = _Google('id-token');
        await tester.pumpWidget(const SizedBox());
        await open(
          tester,
          api(role: 'CUSTOMER', googleStatus: status),
          'CUSTOMER',
        );
        await tester.tap(button);
        await tester.pumpAndSettle();
        expect(find.text(says), findsOneWidget);
      }
    },
  );

  testWidgets('an address Google does not run goes on with an email code', (
    tester,
  ) async {
    GoogleAccounts.device = _Google('id-token');
    await open(
      tester,
      api(
        role: 'CUSTOMER',
        google: {'next': 'EMAIL_CODE', 'email': 'noha@example.com'},
      ),
      'CUSTOMER',
    );
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.text('noha@example.com'), findsOneWidget);
    expect(find.text('إرسال الكود'), findsOneWidget);
    expect(
      find.text('إيميل جوجل ده محتاج كود تأكيد. اطلب الكود وكمّل.'),
      findsOneWidget,
    );
  });

  testWidgets('a new Rider at such an address fills the one page, no code', (
    tester,
  ) async {
    GoogleAccounts.device = _Google('id-token');
    await open(
      tester,
      api(
        role: 'RIDER',
        google: {'next': 'EMAIL_CODE', 'email': 'noha@example.com'},
      ),
      'RIDER',
    );
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.text('إرسال الكود'), findsNothing);
    expect(
      find.text('إيميل جوجل ده مش بيفتح حساب لوحده. كمّل بياناتك هنا.'),
      findsOneWidget,
    );
    await tester.enterText(find.byKey(const ValueKey('name')), 'كابتن');
    await tester.enterText(find.byType(PhoneField), '01012345678');
    await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
    await tester.tap(find.text('إنشاء الحساب'));
    await tester.pumpAndSettle();
    expect(bodies['auth/rider/sign-up']?['email'], 'noha@example.com');
    expect(bodies['auth/rider/sign-up']?.containsKey('ticket'), isFalse);
  });

  Future<bool> byCode(WidgetTester tester, Json verified) async {
    GoogleAccounts.device = _Google('id-token');
    var done = false;
    await open(
      tester,
      api(
        role: 'CUSTOMER',
        google: {'next': 'EMAIL_CODE', 'email': 'noha@example.com'},
        verified: verified,
      ),
      'CUSTOMER',
      done: () => done = true,
    );
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(bodies['auth/google/code'], {
      'idToken': 'id-token',
      'role': 'CUSTOMER',
    });
    await tester.enterText(find.byKey(const ValueKey('code')), '123456');
    await tester.tap(find.text('تأكيد الكود'));
    await tester.pumpAndSettle();
    expect(bodies['auth/google/verify'], {
      'challengeId': 'c1',
      'code': '123456',
    });
    expect(calls, isNot(contains('POST auth/email/verify')));
    return done;
  }

  testWidgets('and the code opens the account that is on the address', (
    tester,
  ) async {
    expect(await byCode(tester, {'next': 'SIGNED_IN', ...session()}), isTrue);
  });

  testWidgets('or makes a new one, without a password', (tester) async {
    expect(await byCode(tester, {...newAccount(), 'name': null}), isFalse);
    expect(find.byType(PasswordField), findsNothing);
    // The number does not sign in without a password, so the screen does not say it does.
    expect(find.textContaining('هتسجّل دخولك بالرقم'), findsNothing);
    expect(find.textContaining('الدخول بزرار جوجل'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('name')), 'نهى');
    await tester.enterText(find.byType(PhoneField), '01012345678');
    await tester.tap(find.text('إنشاء الحساب'));
    await tester.pumpAndSettle();
    expect(bodies['auth/customer/sign-up']?['ticket'], 't' * 43);
    expect(bodies['auth/customer/sign-up']?.containsKey('password'), isFalse);
  });

  testWidgets('an hour later the code is asked for with a new Google token', (
    tester,
  ) async {
    final google = _Google('id-token');
    GoogleAccounts.device = google;
    await open(
      tester,
      api(
        role: 'CUSTOMER',
        google: {'next': 'EMAIL_CODE', 'email': 'noha@example.com'},
        expiredCodes: 1,
      ),
      'CUSTOMER',
    );
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(google.asked, hasLength(2));
    expect(find.byKey(const ValueKey('code')), findsOneWidget);
    expect(find.byType(Notice), findsNothing);
  });

  testWidgets('another Google account picked then starts from its own code', (
    tester,
  ) async {
    GoogleAccounts.device = _Google('id-token');
    final answer = <String, dynamic>{
      'next': 'EMAIL_CODE',
      'email': 'noha@example.com',
    };
    await open(tester, api(role: 'CUSTOMER', google: answer), 'CUSTOMER');
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('code')), findsOneWidget);
    expired = 1;
    answer['email'] = 'samir@example.com';
    await tester.tap(find.text('ابعت كود جديد'));
    await tester.pumpAndSettle();
    // No code went to the new address, so nothing on the screen may say that one did.
    expect(find.byKey(const ValueKey('code')), findsNothing);
    expect(find.text('samir@example.com'), findsOneWidget);
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('code')), findsOneWidget);
  });

  testWidgets('another address typed instead goes the plain email way', (
    tester,
  ) async {
    GoogleAccounts.device = _Google('id-token');
    await open(
      tester,
      api(
        role: 'CUSTOMER',
        google: {'next': 'EMAIL_CODE', 'email': 'noha@example.com'},
      ),
      'CUSTOMER',
    );
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('email')), 'b@b.com');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(calls, contains('POST auth/customer/sign-up/code'));
    expect(calls, isNot(contains('POST auth/google/code')));
  });

  testWidgets('the button is there when the kept session has just ended', (
    tester,
  ) async {
    // The Rider app opens on the sign-in page while the old session is still being tried.
    final store = MemorySessionStore();
    await store.write('R' * 43);
    final service = api(role: 'RIDER', store: store);
    final restoring = service.restore(requiredRole: 'RIDER');
    await open(tester, service, 'RIDER');
    expect(await restoring, isNull);
    await tester.pumpAndSettle();
    expect(calls, contains('POST auth/refresh'));
    expect(button, findsOneWidget);
  });

  testWidgets('the right password in the other app says which app it is for', (
    tester,
  ) async {
    await open(
      tester,
      api(
        role: 'RIDER',
        loginStatus: 401,
        loginBody: {'message': 'This account belongs to the other app'},
      ),
      'RIDER',
    );
    await tester.enterText(find.byType(PhoneField), '01012345678');
    await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
    await tester.tap(find.text('تسجيل الدخول'));
    await tester.pumpAndSettle();
    expect(find.textContaining('حساب عميل، مش حساب مندوب'), findsOneWidget);
    // With an account in each app, the password of the other one says so.
    await tester.pumpWidget(const SizedBox());
    await open(
      tester,
      api(
        role: 'RIDER',
        loginStatus: 401,
        loginBody: {
          'message': 'This password opens your account in the other app',
        },
      ),
      'RIDER',
    );
    await tester.enterText(find.byType(PhoneField), '01012345678');
    await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
    await tester.tap(find.text('تسجيل الدخول'));
    await tester.pumpAndSettle();
    expect(find.textContaining('حسابك في التطبيق التاني'), findsOneWidget);
  });

  test('a refused password says which rule it broke', () async {
    Future<String> refusal(String message) async {
      final service = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((_) async => json({'message': message}, 400)),
      );
      try {
        await service.recoverByEmail('t' * 43, 'x', rider: false);
      } on ApiException catch (e) {
        return e.message;
      }
      return '';
    }

    expect(
      await refusal('Password is too easy to guess'),
      contains('سهلة التخمين'),
    );
    expect(
      await refusal('Password must not contain your phone number'),
      contains('رقم موبايلك'),
    );
    expect(
      await refusal('This step expired; start again'),
      contains('خلص وقتها'),
    );
    expect(
      await refusal('Something else'),
      startsWith('راجع كلمة المرور الجديدة'),
    );
  });

  group('an account without a password confirms with Google', () {
    Future<TayarakApi> account(
      WidgetTester tester, {
      bool enabled = true,
    }) async {
      GoogleAccounts.device = _Google('id-token');
      final service = api(role: 'CUSTOMER', enabled: enabled);
      await service.login('+201012345678', 'x', requiredRole: 'CUSTOMER');
      tester.view.physicalSize = const Size(1200, 3200);
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          home: AccountScreen(api: service),
        ),
      );
      await tester.pumpAndSettle();
      return service;
    }

    testWidgets('to set its first one', (tester) async {
      await account(tester);
      await tester.tap(find.byKey(const ValueKey('account-password')));
      await tester.pumpAndSettle();
      expect(find.text('اعمل كلمة مرور'), findsOneWidget);
      expect(find.byType(PasswordField), findsOneWidget);
      await tester.enterText(find.byType(PasswordField), 'جملة سهلة الحفظ');
      await tester.tap(find.text('حفظ'));
      await tester.pumpAndSettle();
      expect(bodies['auth/password'], {
        'googleToken': 'id-token',
        'newPassword': 'جملة سهلة الحفظ',
      });
      expect(find.text('كلمة المرور اتعملت.'), findsOneWidget);
    });

    testWidgets('to be deleted', (tester) async {
      final service = await account(tester);
      await tester.tap(find.byKey(const ValueKey('account-delete')));
      await tester.pumpAndSettle();
      expect(find.byType(TextField), findsNothing);
      await tester.tap(find.text('امسح الحساب نهائي'));
      await tester.pumpAndSettle();
      expect(bodies['auth/account/deletion'], {
        'googleToken': 'id-token',
        'confirm': 'DELETE',
      });
      expect(service.authenticated, isFalse);
    });
  });

  test('says why when Google is off or the phone is offline', () async {
    final google = GoogleAccounts.device = _Google(null);
    Future<String> refusal(TayarakApi api) => googleProof(
      api,
    ).then((_) => 'done', onError: (Object e) => (e as ApiException).message);
    expect(
      await refusal(api(role: 'CUSTOMER', enabled: false)),
      contains('واقف دلوقتي'),
    );
    final offline = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((_) async => throw http.ClientException('offline')),
    );
    expect(await refusal(offline), contains('اتصال'));
    expect(google.asked, isEmpty);
    expect(await refusal(api(role: 'CUSTOMER')), contains('لازم تأكد'));
  });

  testWidgets('in English', (tester) async {
    useEnglish();
    await showEnglish(
      tester,
      Scaffold(
        body: SignInCard(
          api: api(role: 'CUSTOMER'),
          role: 'CUSTOMER',
          onSignedIn: () async {},
        ),
      ),
    );
    expect(find.text('Continue with Google'), findsOneWidget);
    expectEnglish(tester, find.byType(SignInCard));
  });
}
