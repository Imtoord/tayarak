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
}
