import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object? body, [int status = 200]) => http.Response(
  body == null ? '' : jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Json session() => {
  'accessToken': 'A' * 43,
  'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String(),
};
Json codeSent() => {
  'challengeId': 'challenge',
  'resendAt': DateTime.now()
      .toUtc()
      .add(const Duration(seconds: 60))
      .toIso8601String(),
};
const phrase = 'حصان أزرق بيحب المانجة';

Future<void> open(WidgetTester tester, TayarakApi api, String role) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: Scaffold(
        body: ListView(
          children: [SignInCard(api: api, role: role, onSignedIn: () async {})],
        ),
      ),
    ),
  );
}

/// The phone-code screens, kept for the day an SMS provider is connected: no button opens them now.
Future<void> openPhoneCode(
  WidgetTester tester,
  TayarakApi api,
  AccountTask task,
  ValueChanged<String?> done,
) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () async => done(
            await Navigator.push<String>(
              context,
              MaterialPageRoute(
                builder: (_) => AccountTaskScreen(api: api, task: task),
              ),
            ),
          ),
          child: const Text('open'),
        ),
      ),
    ),
  );
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

Finder field(String label) => find.widgetWithText(TextFormField, label);

/// What the app says when the service answers [status] with [message] to one call made without a session.
Future<String> refusal(
  int status,
  String message,
  Future<Object?> Function(TayarakApi api) call,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient(
      (_) async => json({'statusCode': status, 'message': message}, status),
    ),
  );
  try {
    await call(api);
    return '';
  } on ApiException catch (e) {
    return e.message;
  } finally {
    api.close();
  }
}

/// Signed in, with a phone that kept its session, while [online] says whether the service can be reached.
TayarakApi keptSession(bool Function() online, {VoidCallback? onRefresh}) =>
    TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      store: MemorySessionStore()..value = 'R' * 43,
      transport: MockClient((request) async {
        if (request.url.path.endsWith('auth/refresh')) onRefresh?.call();
        if (!online()) throw http.ClientException('offline');
        return json(
          request.url.path.endsWith('auth/me')
              ? {'id': 'one', 'displayName': 'نهى', 'role': 'CUSTOMER'}
              : {...session(), 'refreshToken': 'N' * 43},
        );
      }),
    );

/// A signed-in customer's own account, on a network that may lose an answer after the service did its work. A right
/// code is good until its ticket is used, and gives a new ticket each time.
class _Account {
  String phone = '+201012345678';
  final calls = <String>[], tickets = <String>[], bodies = <String, Json>{};

  /// What becomes of each change of the number or the password, in turn. Any other one is saved and answered.
  final changes = <http.Response Function()>[];
  bool readable = true;
  int _issued = 0;
  bool _used = false;

  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient(answer),
  );

  static http.Response lost() =>
      throw http.ClientException('Connection closed before the answer');
  static http.Response refused(String message) =>
      json({'statusCode': 400, 'message': message}, 400);

  /// The number is changed, and its ticket used.
  http.Response save() {
    phone = '+201112345678';
    _used = true;
    return view();
  }

  http.Response view() => json({
    'phone': phone,
    'displayName': 'نهى',
    'role': 'CUSTOMER',
    'sessions': [{}],
  });

  Future<http.Response> answer(http.Request request) async {
    final path = request.url.path.replaceFirst('/api/auth/', '');
    calls.add('${request.method} $path');
    if (request.body.isNotEmpty) {
      bodies[path] = jsonDecode(request.body) as Json;
    }
    switch (path) {
      case 'login':
        return json(session());
      case 'me':
        return json({'id': 'one', 'displayName': 'نهى', 'role': 'CUSTOMER'});
      case 'phone/code':
        return json(codeSent());
      case 'code/verify':
        return _used
            ? refused('Invalid or expired code')
            : json({'ticket': 'ticket ${++_issued}'});
      case 'phone':
        tickets.add(bodies[path]!['ticket'] as String);
        return (changes.isEmpty ? save : changes.removeAt(0))();
      case 'password':
        return changes.isEmpty ? json(null, 204) : changes.removeAt(0)();
      case 'account/deletion':
        return json(null, 204);
    }
    return readable ? view() : lost();
  }

  /// Opens «بيانات حسابي» and forgets the calls it took.
  Future<void> open(WidgetTester tester) async {
    addTearDown(api.close);
    await api.login(phone, phrase, requiredRole: 'CUSTOMER');
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: AccountScreen(api: api),
      ),
    );
    await tester.pumpAndSettle();
    calls.clear();
  }

  /// Goes on to the code of a new number.
  Future<void> askNumber(WidgetTester tester) async {
    await tester.tap(find.byKey(const ValueKey('account-phone')));
    await tester.pumpAndSettle();
    await tester.enterText(field('الرقم الجديد'), '01112345678');
    await tester.enterText(field('كلمة المرور الحالية'), phrase);
    await press(tester, 'إرسال الكود');
    await tester.enterText(find.byKey(const ValueKey('code')), '123456');
    calls.clear();
  }

  /// Presses a button and waits for its answer; a lost read is asked for once more after a moment.
  Future<void> press(WidgetTester tester, String label) async {
    await tester.tap(find.widgetWithText(FilledButton, label));
    for (var tick = 0; tick < 6; tick++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    await tester.pumpAndSettle();
  }
}

void main() {
  test('accepts Egyptian numbers the way people write them', () {
    for (final value in [
      '01012345678',
      '٠١٠١٢٣٤٥٦٧٨',
      '010 1234-5678',
      '+20 10 1234 5678',
      '00201012345678',
      // The 0 left in after the country code: it was stored as typed and never matched 010… again.
      '+20 010 1234 5678',
      '002001012345678',
      '201012345678',
      '۰۱۰۱۲۳۴۵۶۷۸',
      // Copied from the contacts or a message: marks that nobody sees, and other kinds of space.
      '\u202a+20 10 1234 5678\u202c',
      '\u2066010 1234 5678\u2069',
      '\u200b01012345678',
      '\ufeff010\u20601234\u200d5678',
      '010\u00a01234\u00a05678',
      '010\u202f1234\u20095678\n',
    ]) {
      expect(phoneNumber(value), '+201012345678', reason: value);
    }
    expect(phoneNumber('+44 7700 900123'), '+447700900123');
    expect(shownPhone('+201012345678'), '01012345678');
    expect(shownPhone('+447700900123'), '+447700900123');
    expect(shownPhone('+20882345678'), '+20882345678');
    for (final value in [
      '',
      '0101234567',
      '1012345678',
      'abc',
      '+0123456789',
    ]) {
      expect(phoneNumber(value), isNull);
    }
  });

  test(
    'an email goes out in plain digits and without the marks that nobody sees',
    () async {
      final sent = <String, Object?>{};
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          final path = request.url.path.replaceFirst('/api/', '');
          if (path == 'auth/me') {
            return json({
              'id': 'one',
              'displayName': 'نهى',
              'role': 'CUSTOMER',
            });
          }
          sent[path] = (jsonDecode(request.body) as Map)['email'];
          return json(path == 'auth/login' ? session() : codeSent());
        }),
      );
      addTearDown(api.close);
      const typed = '\u202aAhmed٢۰@example.com\u202c ';
      await api.login(typed, phrase, requiredRole: 'CUSTOMER');
      for (final rider in [false, true]) {
        await api.sendEmailCode(typed, recovery: false, rider: rider);
      }
      await api.sendEmailCode(typed, recovery: true, rider: false);
      expect(sent, {
        'auth/login': 'Ahmed20@example.com',
        'auth/customer/sign-up/code': 'Ahmed20@example.com',
        'auth/rider/sign-up/code': 'Ahmed20@example.com',
        'auth/email/recovery/code': 'Ahmed20@example.com',
      });
    },
  );

  test('a refused email at the sign-in is named, not «جرّب تاني»', () async {
    Future<Object?> signIn(TayarakApi api, String name) =>
        api.login(name, phrase, requiredRole: 'CUSTOMER');
    expect(
      await refusal(400, 'Invalid email', (api) => signIn(api, 'a@b..com')),
      'الإيميل مش مظبوط. راجعه.',
    );
    // A service older than the sign-in by email, and a sign-in by phone, keep their own words.
    expect(
      await refusal(400, 'Unknown field', (api) => signIn(api, 'a@b.com')),
      'حدّث التطبيق وجرّب تاني.',
    );
    expect(
      await refusal(400, 'Invalid', (api) => signIn(api, '+201012345678')),
      'تعذّر تنفيذ الخطوة. جرّب تاني.',
    );
  });

  test(
    'the limit of a day says so, and that a new password opens the account now',
    () async {
      Future<String> said(String message) => refusal(
        429,
        message,
        (api) => api.login('+201012345678', phrase, requiredRole: 'CUSTOMER'),
      );
      expect(
        await said(
          'Too many login attempts for this number today; try again tomorrow or reset the password',
        ),
        'محاولات كتير النهارده. جرّب بكرة، أو اختار «نسيت كلمة المرور».',
      );
      expect(
        await said('Too many login attempts'),
        'محاولات كتير. استنى شوية وجرب تاني.',
      );
      // Not a sign-in tried too often: the service had no room for it.
      expect(
        await said('Busy; try again'),
        'السيرفر مشغول دلوقتي ومفيش حاجة اتسجلت. جرّب تاني بعد شوية.',
      );
    },
  );

  test('an activation whose answer was lost: the second refusal says to try signing in', () async {
    var tries = 0;
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((_) async {
        if (tries++ == 0) throw http.ClientException('Connection closed');
        return json({
          'statusCode': 400,
          'message': 'Invalid or expired code, or a password shorter than this account needs',
        }, 400);
      }),
    );
    addTearDown(api.close);
    Future<String> press() async {
      try {
        await api.activateAccount('+201012345678', 'ABCDE12345', phrase);
        return '';
      } on ApiException catch (e) {
        return e.message;
      }
    }

    expect(await press(), 'مفيش اتصال بالخدمة. جرّب تاني.');
    expect(
      await press(),
      allOf(
        startsWith('الكود أو الرقم غلط، أو الكود خلص وقته.'),
        contains(
          'يمكن حسابك اتفعّل خلاص، فجرّب تسجّل دخولك بكلمة المرور اللي اخترتها دلوقتي.',
        ),
        endsWith('اطلب كود جديد من الإدارة.'),
      ),
    );
  });

  test('a weak new password is never called a wrong code', () async {
    var message = '';
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient(
        (request) async => switch (request.url.path) {
          '/api/auth/login' => json(session()),
          '/api/auth/me' => json({
            'id': 'one',
            'displayName': 'نهى',
            'role': 'CUSTOMER',
          }),
          _ => json({'statusCode': 400, 'message': message}, 400),
        },
      ),
    );
    addTearDown(api.close);
    Future<String> said(Future<Object?> Function() call) async {
      await api.login('+201012345678', phrase, requiredRole: 'CUSTOMER');
      try {
        await call();
      } on ApiException catch (e) {
        return e.message;
      }
      return '';
    }

    final steps = <Future<Object?> Function()>[
      () async => api.activateAccount('+201012345678', 'ABCDE12345', '1'),
      () async => api.recoverPassword('ticket', '1'),
      () async => api.recoverByEmail('ticket', '1', rider: false),
      () async => api.changePassword(phrase, '1'),
      () => api.customerSignUp(
        'ticket',
        name: 'نهى',
        phone: '+201012345678',
        password: '1',
      ),
      () => api.riderSignUp(
        'ticket',
        name: 'نهى',
        phone: '+201012345678',
        regionId: 'r1',
        vehicle: 'BICYCLE',
        password: '1',
      ),
    ];
    for (final (answer, text) in [
      (
        'Password is too easy to guess',
        'كلمة المرور دي سهلة التخمين. اختار كلمة أصعب، زي جملة من كام كلمة.',
      ),
      (
        'Password is too easy to guess: use more different characters',
        'كلمة المرور دي سهلة التخمين. اختار كلمة أصعب، زي جملة من كام كلمة.',
      ),
      (
        'Password must not contain your phone number',
        'كلمة المرور مينفعش يكون فيها رقم موبايلك.',
      ),
      (
        'Password must not contain invisible characters',
        'كلمة المرور فيها حرف مش ظاهر. اكتبها بإيدك من غير نسخ.',
      ),
    ]) {
      message = answer;
      for (final step in steps) {
        expect(await said(step), text, reason: answer);
      }
    }
    // Any other refusal still means the code or the ticket.
    message = 'Invalid or expired code';
    expect(await said(steps[0]), contains('الكود أو الرقم غلط'));
    expect(await said(steps[1]), 'الخطوة خلص وقتها. ابدأ من الأول.');
  });

  testWidgets(
    'opened offline: says so on a small phone, keeps trying, and never asks to sign in',
    (tester) async {
      tester.view
        ..physicalSize = const Size(320, 480)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      var online = false, asked = 0;
      final done = <Identity?>[];
      final api = keptSession(() => online, onRefresh: () => asked++);
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          builder: (context, page) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: const TextScaler.linear(2)),
            child: Directionality(
              textDirection: TextDirection.rtl,
              child: page!,
            ),
          ),
          home: Scaffold(
            body: SessionStart(api: api, role: 'CUSTOMER', onDone: done.add),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال بالخدمة'), findsOneWidget);
      expect(find.textContaining('انت لسه داخل بحسابك'), findsOneWidget);
      expect(asked, 1);
      final again = find.text('جرّب تاني');
      await tester.scrollUntilVisible(again, 80);
      await tester.ensureVisible(again);
      await tester.pumpAndSettle();
      await tester.tap(again);
      await tester.pumpAndSettle();
      expect(asked, 2);
      expect(done, isEmpty);

      // By itself, twice a minute.
      await tester.pump(const Duration(seconds: 31));
      await tester.pumpAndSettle();
      expect(asked, 3);
      expect(find.text('مفيش اتصال بالخدمة'), findsOneWidget);

      // At once when the app comes back to the front.
      online = true;
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
      }
      await tester.pump();
      await tester.pump();
      expect(done.map((me) => me?.name), ['نهى']);
      expect(api.authenticated, isTrue);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets("the keyboard's own key signs in after the password", (
    tester,
  ) async {
    final sent = <Json>[];
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        if (request.url.path == '/api/auth/login') {
          sent.add(jsonDecode(request.body) as Json);
          return json(session());
        }
        return request.url.path.endsWith('/me')
            ? json({'id': 'c1', 'displayName': 'نهى', 'role': 'CUSTOMER'})
            : json({}, 404);
      }),
    );
    addTearDown(api.close);
    await open(tester, api, 'CUSTOMER');
    await tester.enterText(field('رقم الموبايل'), '01012345678');
    await tester.enterText(field('كلمة المرور'), 'short');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(find.text('كلمة المرور 8 حروف على الأقل'), findsOneWidget);
    expect(sent, isEmpty);
    await tester.enterText(field('كلمة المرور'), phrase);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(sent.single['phone'], '+201012345678');
    expect(api.authenticated, isTrue);
  });

  testWidgets('a setup code may be typed with Arabic digits', (tester) async {
    Json? sent;
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        sent = jsonDecode(request.body) as Json;
        return json(null, 204);
      }),
    );
    addTearDown(api.close);
    await openPhoneCode(tester, api, AccountTask.activate, (_) {});
    await tester.enterText(field('رقم الموبايل'), '٠١٠١٢٣٤٥٦٧٨');
    await tester.enterText(field('كود التفعيل'), 'ABCDE١٢٣٤٥');
    await tester.enterText(field('كلمة المرور الجديدة'), phrase);
    await tester.tap(find.widgetWithText(FilledButton, 'تفعيل الحساب'));
    await tester.pumpAndSettle();
    expect(sent, {
      'phone': '+201012345678',
      'code': 'ABCDE12345',
      'password': phrase,
    });
  });

  for (final (size, keyboard, scale) in [
    (const Size(360, 800), 300.0, 1.0),
    // The smallest phone with the largest text: the words scroll, and the button never leaves the screen.
    (const Size(320, 568), 250.0, 2.0),
  ]) {
    testWidgets(
      'a refused activation says why over its button, with the keyboard open (${size.width.toInt()} px, text x$scale)',
      (tester) async {
        final api = TayarakApi(
          base: Uri.parse('https://synthetic.example/api/'),
          transport: MockClient((_) async => json({}, 400)),
        );
        addTearDown(api.close);
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        await openPhoneCode(tester, api, AccountTask.activate, (_) {});
        tester.view
          ..physicalSize = size
          ..devicePixelRatio = 1
          ..viewInsets = FakeViewPadding(bottom: keyboard);
        await tester.enterText(field('رقم الموبايل'), '01012345678');
        await tester.enterText(field('كود التفعيل'), 'ABCDE12345');
        await tester.enterText(field('كلمة المرور الجديدة'), phrase);
        await tester.pumpAndSettle();
        final press = find.widgetWithText(FilledButton, 'تفعيل الحساب');
        await tester.tap(press);
        await tester.pumpAndSettle();
        final reason = find.textContaining('الكود أو الرقم غلط');
        expect(reason, findsOneWidget);
        final words = tester.getRect(reason), button = tester.getRect(press);
        final top = tester.getRect(find.byType(BottomBar)).top;
        expect(words.top, greaterThan(top));
        expect(words.top, lessThan(button.top));
        expect(button.bottom, lessThanOrEqualTo(size.height - keyboard));
        expect(press.hitTestable(), findsOneWidget);
        // Some of the form is still there to be corrected.
        expect(top, greaterThan((size.height - keyboard) / 4));
        // The last words are reached by pulling the first ones up.
        await tester.dragFrom(
          words.topCenter + const Offset(0, 20),
          const Offset(0, -2000),
        );
        await tester.pumpAndSettle();
        expect(
          tester.getRect(reason).bottom,
          lessThanOrEqualTo(tester.getRect(press).top),
        );
      },
    );
  }

  testWidgets(
    'an activation whose answer was lost opens the account at the next press',
    (tester) async {
      var tries = 0;
      Json? opened;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          switch (request.url.path) {
            case '/api/auth/activate':
              if (tries++ == 0) throw http.ClientException('Connection closed');
              return json({'message': 'Invalid activation'}, 400);
            case '/api/auth/login':
              opened = jsonDecode(request.body) as Json;
              return json(session());
          }
          return json({'id': 'one', 'displayName': 'نهى', 'role': 'CUSTOMER'});
        }),
      );
      addTearDown(api.close);
      String? back;
      await openPhoneCode(tester, api, AccountTask.activate, (v) => back = v);
      await tester.enterText(field('رقم الموبايل'), '01012345678');
      await tester.enterText(field('كود التفعيل'), 'ABCDE12345');
      await tester.enterText(field('كلمة المرور الجديدة'), phrase);
      final press = find.widgetWithText(FilledButton, 'تفعيل الحساب');
      await tester.tap(press);
      await tester.pumpAndSettle();
      expect(back, isNull);
      await tester.tap(press);
      await tester.pumpAndSettle();
      expect(opened, {
        'phone': '+201012345678',
        'password': phrase,
        'role': 'CUSTOMER',
      });
      expect(back, '+201012345678');
      expect(api.authenticated, isTrue);
    },
  );

  testWidgets('recovery returns to sign-in with the same number', (
    tester,
  ) async {
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient(
        (request) async => switch (request.url.path) {
          '/api/auth/recovery/code' => json(codeSent()),
          '/api/auth/code/verify' => json({'ticket': 'ticket'}),
          '/api/auth/recovery' => json(null, 204),
          _ => json({}, 500),
        },
      ),
    );
    addTearDown(api.close);
    String? back;
    await openPhoneCode(tester, api, AccountTask.recover, (v) => back = v);
    await tester.enterText(field('رقم الموبايل'), '01012345678');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pump();
    await tester.pump();
    await tester.enterText(find.byKey(const ValueKey('code')), '123456');
    await tester.tap(find.text('تأكيد الكود'));
    await tester.pump();
    await tester.pump();
    await tester.enterText(field('كلمة المرور الجديدة'), 'short');
    await tester.tap(find.text('حفظ كلمة المرور'));
    await tester.pump();
    expect(find.text('كلمة المرور لازم تكون 15 حرف على الأقل'), findsOneWidget);
    await tester.enterText(field('كلمة المرور الجديدة'), phrase);
    await tester.tap(find.text('حفظ كلمة المرور'));
    await tester.pumpAndSettle();
    expect(back, '+201012345678');
    expect(api.authenticated, isFalse);
  });

  testWidgets('a person changes their name and phone from their account', (
    tester,
  ) async {
    final sent = <String>[];
    var view = {
      'phone': '+201012345678',
      'displayName': 'نهى',
      'sessions': [{}, {}],
    };
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path.replaceFirst('/api/auth/', '');
        if (request.method != 'GET') sent.add('$path ${request.body}');
        switch (path) {
          case 'login':
            return json(session());
          case 'me':
            return json({
              'id': 'one',
              'displayName': 'نهى',
              'role': 'CUSTOMER',
            });
          case 'account' when request.method == 'PATCH':
            view = {...view, 'displayName': 'نهى علي'};
          case 'phone/code':
            return json(codeSent());
          case 'code/verify':
            return json({'ticket': 'ticket'});
          case 'phone':
            view = {...view, 'phone': '+201112345678'};
          case 'sessions/end-others':
            view = {
              ...view,
              'sessions': [{}],
            };
            return json(null, 204);
        }
        return json(view);
      }),
    );
    addTearDown(api.close);
    await api.login('+201012345678', phrase, requiredRole: 'CUSTOMER');
    await tester.pumpWidget(MaterialApp(home: AccountScreen(api: api)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('الاسم'));
    await tester.pumpAndSettle();
    await tester.enterText(field('اسمك'), 'نهى علي');
    await tester.tap(find.text('حفظ'));
    await tester.pumpAndSettle();
    expect(find.text('نهى علي'), findsOneWidget);
    expect(api.identity!.name, 'نهى علي');
    await tester.tap(find.text('رقم الموبايل'));
    await tester.pumpAndSettle();
    await tester.enterText(field('الرقم الجديد'), '01112345678');
    await tester.enterText(field('كلمة المرور الحالية'), phrase);
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(jsonDecode(sent.last.substring(sent.last.indexOf(' ') + 1)), {
      'phone': '+201112345678',
      'password': phrase,
    });
    expect(find.text('الكود 6 أرقام وصالح 10 دقايق.'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('code')), '123456');
    await tester.tap(find.text('تأكيد الرقم الجديد'));
    await tester.pumpAndSettle();
    expect(find.textContaining('\u206601112345678\u2069'), findsOneWidget);
    await tester.tap(find.text('خروج من الأجهزة التانية'));
    await tester.pumpAndSettle();
    expect(find.textContaining('حسابك مفتوح'), findsNothing);
  });

  group('a new number whose answer was lost', () {
    const confirm = 'تأكيد الرقم الجديد',
        done = 'الرقم اتغير. ادخل بيه المرة الجاية.',
        wrong = 'الكود غلط أو خلص وقته.';
    Finder shows(String number) => find.text('\u2066$number\u2069');

    testWidgets('is found in the account at once', (tester) async {
      final service = _Account();
      service.changes.add(() {
        service.save();
        return _Account.lost();
      });
      await service.open(tester);
      await service.askNumber(tester);
      await service.press(tester, confirm);
      expect(find.text(done), findsOneWidget);
      expect(shows('01112345678'), findsOneWidget);
      expect(service.calls, [
        'POST code/verify',
        'POST phone',
        'GET account',
        // The account page, when the step closed.
        'GET account',
      ]);
    });

    testWidgets('is found by the next press, which sends nothing again', (
      tester,
    ) async {
      final service = _Account();
      service.changes.add(() {
        service.save();
        service.readable = false;
        return _Account.lost();
      });
      await service.open(tester);
      await service.askNumber(tester);
      await service.press(tester, confirm);
      expect(find.text('مفيش اتصال بالخدمة. جرّب تاني.'), findsOneWidget);
      service
        ..readable = true
        ..calls.clear();
      await service.press(tester, confirm);
      expect(find.text(wrong), findsNothing);
      expect(find.text(done), findsOneWidget);
      expect(shows('01112345678'), findsOneWidget);
      expect(service.calls, ['GET account', 'GET account']);
    });

    testWidgets(
      'and never reached the service goes out again with the same ticket',
      (tester) async {
        final service = _Account()..changes.add(_Account.lost);
        await service.open(tester);
        await service.askNumber(tester);
        await service.press(tester, confirm);
        expect(find.text('مفيش اتصال بالخدمة. جرّب تاني.'), findsOneWidget);
        expect(find.text(confirm), findsOneWidget);
        await service.press(tester, confirm);
        expect(find.text(done), findsOneWidget);
        expect(shows('01112345678'), findsOneWidget);
        expect(service.tickets, ['ticket 1', 'ticket 1']);
        expect(
          service.calls.where((call) => call == 'POST code/verify'),
          hasLength(1),
        );
      },
    );

    testWidgets(
      'and was saved late: the refusal of the next press is not told',
      (tester) async {
        final service = _Account();
        service.changes.addAll([
          _Account.lost,
          () {
            service.save();
            return _Account.refused('This step expired; start again');
          },
        ]);
        await service.open(tester);
        await service.askNumber(tester);
        await service.press(tester, confirm);
        expect(find.text(confirm), findsOneWidget);
        await service.press(tester, confirm);
        expect(find.text(done), findsOneWidget);
        expect(shows('01112345678'), findsOneWidget);
      },
    );

    testWidgets('shows on the account page also when the person gives up', (
      tester,
    ) async {
      final service = _Account();
      service.changes.add(() {
        service.save();
        service.readable = false;
        return _Account.lost();
      });
      await service.open(tester);
      expect(shows('01012345678'), findsOneWidget);
      await service.askNumber(tester);
      await service.press(tester, confirm);
      service.readable = true;
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(shows('01112345678'), findsOneWidget);
      expect(shows('01012345678'), findsNothing);
    });
  });

  testWidgets(
    'a ticket that is over is given up, and the code is checked again',
    (tester) async {
      final service = _Account();
      service.changes.add(
        () => _Account.refused('This step expired; start again'),
      );
      await service.open(tester);
      await service.askNumber(tester);
      await service.press(tester, 'تأكيد الرقم الجديد');
      expect(find.textContaining('الخطوة دي خلص وقتها'), findsOneWidget);
      // Nothing was lost, so there is nothing to look for in the account.
      expect(service.calls, ['POST code/verify', 'POST phone']);
      await service.press(tester, 'تأكيد الرقم الجديد');
      expect(service.tickets, ['ticket 1', 'ticket 2']);
      expect(find.text('الرقم اتغير. ادخل بيه المرة الجاية.'), findsOneWidget);
    },
  );

  testWidgets(
    'a new password whose answer was lost: the next refusal says that it may be saved',
    (tester) async {
      final service = _Account()
        ..changes.addAll([
          () => _Account.refused('The current password is wrong'),
          _Account.lost,
          () => _Account.refused('The current password is wrong'),
        ]);
      await service.open(tester);
      await tester.tap(find.byKey(const ValueKey('account-password')));
      await tester.pumpAndSettle();
      await tester.enterText(field('كلمة المرور الحالية'), phrase);
      await tester.enterText(field('كلمة المرور الجديدة'), '$phrase أوي');
      await service.press(tester, 'حفظ');
      expect(
        find.text('كلمة المرور الحالية غلط، أو الجديدة زي القديمة.'),
        findsOneWidget,
      );
      await service.press(tester, 'حفظ');
      expect(find.text('مفيش اتصال بالخدمة. جرّب تاني.'), findsOneWidget);
      await service.press(tester, 'حفظ');
      expect(
        find.text(
          'كلمة المرور الحالية غلط، أو الجديدة اتحفظت من أول مرة. جرّب تسجّل دخولك بالجديدة.',
        ),
        findsOneWidget,
      );
    },
  );

  for (final (size, keyboard, scale) in [
    (const Size(360, 640), 280.0, 1.0),
    (const Size(360, 640), 0.0, 2.0),
    (const Size(320, 568), 250.0, 2.0),
  ]) {
    testWidgets(
      'an account is deleted on a small phone (${size.width.toInt()} px, keyboard ${keyboard.toInt()}, text x$scale)',
      (tester) async {
        tester.view
          ..physicalSize = size
          ..devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        final service = _Account();
        await service.open(tester);
        final row = find.byKey(const ValueKey('account-delete'));
        await tester.scrollUntilVisible(row, 100);
        await tester.ensureVisible(row);
        await tester.pumpAndSettle();
        await tester.tap(row);
        await tester.pumpAndSettle();
        final typed = find.descendant(
          of: find.byType(AlertDialog),
          matching: find.byType(EditableText),
        );
        final delete = find.widgetWithText(FilledButton, 'امسح الحساب نهائي');

        // Without the password it stays open and says what is missing, where it is seen.
        await tester.tap(delete);
        await tester.pumpAndSettle();
        expect(find.byType(AlertDialog), findsOneWidget);
        expect(
          find.text('اكتب كلمة المرور الأول.').hitTestable(),
          findsOneWidget,
        );
        expect(service.calls, isEmpty);

        // The field is over the buttons and takes the touch, with the keyboard open as well.
        await tester.ensureVisible(typed);
        await tester.pumpAndSettle();
        expect(typed.hitTestable(), findsOneWidget);
        await tester.tap(typed);
        tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
        await tester.pumpAndSettle();
        expect(typed.hitTestable(), findsOneWidget);
        expect(
          tester.getRect(typed).bottom,
          lessThanOrEqualTo(
            tester.getRect(find.widgetWithText(FilledButton, 'رجوع')).top,
          ),
        );
        await tester.enterText(typed, phrase);
        await tester.pumpAndSettle();
        expect(find.text('اكتب كلمة المرور الأول.'), findsNothing);
        expect(delete.hitTestable(), findsOneWidget);
        await tester.tap(delete);
        await tester.pumpAndSettle();
        expect(service.bodies['account/deletion'], {
          'password': phrase,
          'confirm': 'DELETE',
        });
      },
    );
  }
}
