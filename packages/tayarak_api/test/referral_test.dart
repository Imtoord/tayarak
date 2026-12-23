import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(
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
        return json({'id': 'me', 'role': 'CUSTOMER', 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Json credit([Json change = const {}]) => {
  'id': 'r1',
  'code': 'RF-ABCDEFGHJKMN',
  'amountPiasters': 1500,
  'minGoodsPiasters': 0,
  'expiresAt': '2027-01-05T10:00:00.000Z',
  'reason': 'YOU_JOINED',
  'state': 'AVAILABLE',
  ...change,
};
Json summary([Json change = const {}]) => {
  'code': 'ABCD2345XY',
  'referredCount': 0,
  'rewardedCount': 0,
  'hasReferrer': false,
  'canAttach': true,
  'rewardsEnabled': false,
  'realOrdersEnabled': false,
  'credits': <Json>[],
  'currency': 'EGP',
  ...change,
};

void main() {
  test('reads a summary strictly', () {
    expect(ReferralSummary.fromJson(summary()).code, 'ABCD2345XY');
    expect(
      () => ReferralSummary.fromJson(summary({'code': 'abc'})),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => ReferralSummary.fromJson(
        summary({
          'credits': [
            credit({'state': 'GIFTED'}),
          ],
        }),
      ),
      throwsA(isA<ApiException>()),
    );
  });

  testWidgets('shows and copies the code, and attaches a friend\'s code once', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    final keys = <String>[], bodies = <Json>[];
    var attached = false;
    final api = await signedIn((request) async {
      if (request.method == 'POST') {
        keys.add(request.headers['Idempotency-Key']!);
        bodies.add(jsonDecode(request.body) as Json);
        if (keys.length == 1) return json({}, 500);
        attached = true;
        return json({'attached': true}, 201);
      }
      return json(
        attached
            ? summary({'canAttach': false, 'hasReferrer': true})
            : summary(),
      );
    });
    await tester.pumpWidget(app(ReferralScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('ABCD2345XY'), findsOneWidget);
    expect(find.textContaining('رصيد الدعوات لسه مش متاح'), findsOneWidget);
    await tester.tap(find.text('انسخ الكود'));
    await tester.pumpAndSettle();
    expect(copied, 'ABCD2345XY');
    expect(find.text('الكود اتنسخ. ابعته لصحابك.'), findsOneWidget);

    await tester.tap(find.text('سجّل الكود'));
    await tester.pumpAndSettle();
    expect(keys, isEmpty);
    expect(find.text('اكتب كود صاحبك الأول.'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'wxyz-٢٣٤٥٦a');
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('سجّل الكود'));
      await tester.pumpAndSettle();
    }
    expect(keys, hasLength(2));
    expect(keys.toSet(), hasLength(1), reason: 'a retry keeps its key');
    expect(bodies.last, {'code': 'wxyz-23456a'});
    expect(find.text('تمام! الكود اتسجّل على حسابك.'), findsOneWidget);
    expect(find.text('حسابك عليه كود صاحبك.'), findsOneWidget);
    expect(find.text('سجّل الكود'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('explains a refused code in Arabic', (tester) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    final api = await signedIn(
      (request) async =>
          request.method == 'POST' ? json({}, 409) : json(summary()),
    );
    await tester.pumpWidget(app(ReferralScreen(api: api)));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'ABCD2345XY');
    await tester.tap(find.text('سجّل الكود'));
    await tester.pumpAndSettle();
    expect(find.textContaining('مينفعش تستخدم الكود ده'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('lists credits with their state and expiry, never another name', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    final api = await signedIn(
      (request) async => json(
        summary({
          'referredCount': 2,
          'rewardedCount': 1,
          'rewardsEnabled': true,
          'credits': [
            credit(),
            credit({
              'id': 'r2',
              'code': 'RF-ZZZZZZZZZZZZ',
              'reason': 'YOU_INVITED',
              'state': 'USED',
              'amountPiasters': 2500,
            }),
            credit({'id': 'r3', 'state': 'REVOKED'}),
          ],
        }),
      ),
    );
    await tester.pumpWidget(app(CreditsScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('متاح'), findsOneWidget);
    expect(find.text('اتستخدم'), findsOneWidget);
    expect(find.text('اتلغى'), findsOneWidget);
    expect(find.text('علشان صاحبك استلم أول طلب بكودك'), findsOneWidget);
    expect(find.textContaining('صالح لحد'), findsNWidgets(3));
    expect(find.text('RF-ABCDEFGHJKMN'), findsOneWidget);
    expect(
      find.text('RF-ZZZZZZZZZZZZ'),
      findsNothing,
      reason: 'a used code is not offered',
    );
    expect(find.textContaining('الطلبات التجريبية بس'), findsOneWidget);

    await tester.pumpWidget(app(ReferralScreen(api: api)));
    await tester.pumpAndSettle();
    // The two counts the service gives, each on its own tile.
    expect(find.text('2'), findsOneWidget);
    expect(find.text('صحاب استخدموا كودك'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    expect(find.text('منهم اتصرفلك عنهم رصيد'), findsOneWidget);
    expect(find.text('1 متاح'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('shows an empty wallet', (tester) async {
    final api = await signedIn((request) async => json(summary()));
    await tester.pumpWidget(app(CreditsScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('لسه مفيش رصيد'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });
}
