import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';

http.Response json(Object? body, [int status = 200]) => http.Response(
  body == null ? '' : jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Json session() => {
  'accessToken': 'A' * 43,
  'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String(),
};
Json sms() => {
  'challengeId': 'challenge',
  'resendAt': DateTime.now()
      .toUtc()
      .add(const Duration(seconds: 60))
      .toIso8601String(),
  'simulatedCode': '123456',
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

void main() {
  test('accepts Egyptian numbers the way people write them', () {
    for (final value in [
      '01012345678',
      '٠١٠١٢٣٤٥٦٧٨',
      '010 1234-5678',
      '+20 10 1234 5678',
      '00201012345678',
    ]) {
      expect(phoneNumber(value), '+201012345678');
    }
    for (final value in ['', '0101234567', 'abc', '+0123456789']) {
      expect(phoneNumber(value), isNull);
    }
  });

  testWidgets('a customer signs up with one verified phone', (tester) async {
    final calls = <String, Json>{};
    var guesses = 0;
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path.replaceFirst('/api/auth/', '');
        if (request.body.isNotEmpty) {
          calls[path] = jsonDecode(request.body) as Json;
        }
        if (path != 'me') {
          expect(request.headers.containsKey('Authorization'), isFalse);
        }
        return switch (path) {
          'sign-up/code' => json(sms()),
          'code/verify' =>
            ++guesses == 1 ? json({}, 400) : json({'ticket': 'ticket'}),
          'sign-up' => json(session(), 201),
          _ => json({'id': 'new', 'displayName': 'نهى', 'role': 'CUSTOMER'}),
        };
      }),
    );
    addTearDown(api.close);
    await openPhoneCode(tester, api, AccountTask.signUp, (_) {});
    await tester.tap(find.text('إرسال الكود'));
    await tester.pumpAndSettle();
    expect(find.text('اكتب رقم زي 01012345678'), findsOneWidget);
    await tester.enterText(field('رقم الموبايل'), '٠١٠١٢٣٤٥٦٧٨');
    await tester.tap(find.text('إرسال الكود'));
    await tester.pump();
    await tester.pump();
    expect(calls['sign-up/code'], {'phone': '+201012345678'});
    expect(find.textContaining('رسالة تجريبية'), findsOneWidget);
    expect(find.textContaining('كود جديد بعد'), findsOneWidget);
    for (final code in ['000000', '123456']) {
      await tester.enterText(find.byKey(const ValueKey('code')), code);
      await tester.tap(find.text('تأكيد الكود'));
      await tester.pump();
      await tester.pump();
      if (code == '000000') {
        expect(find.text('الكود غلط أو خلص وقته.'), findsOneWidget);
      }
    }
    await tester.enterText(field('اسمك'), ' نهى ');
    await tester.enterText(field('كلمة المرور الجديدة'), phrase);
    await tester.tap(find.text('إنشاء الحساب'));
    await tester.pumpAndSettle();
    expect(calls['sign-up'], {
      'ticket': 'ticket',
      'displayName': 'نهى',
      'password': phrase,
    });
    expect(api.authenticated, isTrue);
    expect(api.identity!.name, 'نهى');
    expect(tester.takeException(), isNull);
  });

  testWidgets('recovery returns to sign-in with the same number', (
    tester,
  ) async {
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient(
        (request) async => switch (request.url.path) {
          '/api/auth/recovery/code' => json(sms()),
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
            return json(sms());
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
    await tester.enterText(find.byKey(const ValueKey('code')), '123456');
    await tester.tap(find.text('تأكيد الرقم الجديد'));
    await tester.pumpAndSettle();
    expect(find.textContaining('+201112345678'), findsOneWidget);
    await tester.tap(find.text('خروج من الأجهزة التانية'));
    await tester.pumpAndSettle();
    expect(find.textContaining('حسابك مفتوح'), findsNothing);
  });
}
