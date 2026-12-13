import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/l10n_en.dart';
import 'package:tayarak_customer/main.dart';

final _arabic = RegExp(r'[\u0600-\u06FF]');

/// Visible Arabic outside the shared package's widgets (translated separately) and the switch's own label.
List<String> arabicOnScreen(WidgetTester tester) => [
  for (final element in find.byType(Text).evaluate())
    if (find
            .ancestor(
              of: find.byWidget(element.widget),
              matching: find.byWidgetPredicate(
                (w) => w is SignInCard || w is LanguageSwitch,
              ),
            )
            .evaluate()
            .isEmpty &&
        _arabic.hasMatch((element.widget as Text).data ?? ''))
      (element.widget as Text).data!,
];

TextDirection direction(WidgetTester tester) =>
    Directionality.of(tester.element(find.byType(Scaffold).first));

Future<void> switchLanguage(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('language-switch')).first);
  await tester.pumpAndSettle();
}

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn() async {
  final api = TayarakApi(
    base: Uri.parse('https://api.example.com/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return response({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('me')) {
        return response({
          'id': 'synthetic-customer',
          'displayName': 'Test Customer',
          'role': 'CUSTOMER',
        });
      }
      return response({});
    }),
  );
  await api.login(
    '+10000000000000',
    'synthetic test password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

void main() {
  setUpAll(() => addEnglish(customerEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets('the home switch turns the app English and LTR, and back', (
    tester,
  ) async {
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    expect(direction(tester), TextDirection.rtl);
    expect(find.text('English'), findsOneWidget);

    await switchLanguage(tester);
    expect(appLanguage.value, AppLanguage.en);
    expect(direction(tester), TextDirection.ltr);
    expect(find.text('Choose delivery area'), findsOneWidget);
    expect(find.text('Home'), findsOneWidget);
    expect(arabicOnScreen(tester), isEmpty);
    // The category row carries only what the service tiles do not, so a shop category such as Bakeries is
    // the label that proves the row translated, not Restaurants, which the service tile owns.
    await tester.scrollUntilVisible(
      find.text('Bakeries'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(arabicOnScreen(tester), isEmpty);

    // The other tabs of a signed-out customer.
    for (final tab in ['Sections', 'Support', 'My orders', 'Account']) {
      await tester.tap(find.text(tab));
      await tester.pumpAndSettle();
      expect(arabicOnScreen(tester), isEmpty, reason: tab);
      expect(direction(tester), TextDirection.ltr);
    }
    // The account has the switch too; it brings Arabic back.
    expect(find.text('Welcome to Tayarak'), findsOneWidget);
    await switchLanguage(tester);
    expect(appLanguage.value, AppLanguage.ar);
    expect(direction(tester), TextDirection.rtl);
    expect(find.text('اختار منطقة التوصيل'), findsOneWidget);
    expect(find.text('English'), findsOneWidget);
  });

  testWidgets('a signed-in customer account reads in English', (tester) async {
    final api = await signedIn();
    await tester.pumpWidget(
      LanguageScope(
        builder: (context, language) => MaterialApp(
          locale: appLocale,
          supportedLocales: supportedAppLocales,
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: CustomerHome(client: api),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await switchLanguage(tester);
    expect(direction(tester), TextDirection.ltr);
    expect(find.text('Search for a shop or product…'), findsOneWidget);
    await tester.tap(find.text('Account'));
    await tester.pumpAndSettle();
    expect(find.text('Hi Test Customer'), findsOneWidget);
    expect(find.byType(CustomerAccount), findsOneWidget);
    expect(find.text('Shops and basket'), findsOneWidget);
    expect(arabicOnScreen(tester), isEmpty);
    await tester.scrollUntilVisible(
      find.text('My addresses'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(arabicOnScreen(tester), isEmpty);
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('language-switch')),
      -300,
      scrollable: find.byType(Scrollable).first,
    );
    await switchLanguage(tester);
    expect(appLanguage.value, AppLanguage.ar);
    expect(direction(tester), TextDirection.rtl);
  });
}
