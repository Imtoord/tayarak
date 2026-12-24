import 'dart:convert';

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/customer_design.dart';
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

/// A signed-in customer; [cart] is what the service answers for their cart.
Future<TayarakApi> signedIn({Map<String, Object?> cart = const {}}) async {
  final api = TayarakApi(
    base: Uri.parse('https://api.example.com/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('/cart')) return response(cart);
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

  testWidgets(
    'the account\'s language row turns the app English and LTR, and back',
    (tester) async {
      await tester.pumpWidget(const TayarakCustomer());
      await tester.pumpAndSettle();
      expect(direction(tester), TextDirection.rtl);
      await tester.tap(find.text('حسابي'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('language-switch')),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await switchLanguage(tester);
      expect(appLanguage.value, AppLanguage.en);
      expect(direction(tester), TextDirection.ltr);

      await tester.tap(find.text('Home'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Choose delivery area'), findsWidgets);
      expect(arabicOnScreen(tester), isEmpty);
      await tester.scrollUntilVisible(
        find.text('What would you like to eat?'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(arabicOnScreen(tester), isEmpty);

      // The other tabs of a signed-out customer.
      for (final tab in ['Offers', 'My orders', 'Account']) {
        await tester.tap(find.text(tab));
        await tester.pumpAndSettle();
        expect(arabicOnScreen(tester), isEmpty, reason: tab);
        expect(direction(tester), TextDirection.ltr);
      }
      expect(find.text('Welcome to Tayarak'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('language-switch')),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await switchLanguage(tester);
      expect(appLanguage.value, AppLanguage.ar);
      expect(direction(tester), TextDirection.rtl);
      expect(find.textContaining('اختار منطقة التوصيل'), findsWidgets);
    },
  );

  testWidgets(
    'after a change of language the cart bar waits for the start-up picture and stays above the tabs',
    (tester) async {
      final api = await signedIn(
        cart: {
          'id': 'c1',
          'regionId': 'r1',
          'version': 1,
          'productsTotalPiasters': 2000,
          'items': [
            {
              'productId': 'p1',
              'branchId': 'b1',
              'branchLabel': 'فرع تجريبي',
              'name': 'رز',
              'qty': 2,
              'observedUnitPricePiasters': 1000,
              'currentUnitPricePiasters': 1000,
              'available': true,
              'priceChanged': false,
            },
          ],
        },
      );
      addTearDown(api.close);
      await tester.pumpWidget(TayarakCustomer(client: api));
      await tester.pumpAndSettle();
      void aboveTabs(String tab) => expect(
        tester.getRect(find.byType(RedCartBar)).bottom,
        lessThanOrEqualTo(
          tester
              .getRect(
                find
                    .ancestor(
                      of: find.text(tab),
                      matching: find.byType(InkWell),
                    )
                    .first,
              )
              .top,
        ),
      );
      aboveTabs('الرئيسية');

      await tester.tap(find.text('حسابي'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('language-switch')),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(find.byKey(const ValueKey('language-switch')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byType(RedCartBar), findsNothing, reason: 'the picture');
      await tester.pumpAndSettle();
      aboveTabs('Home');
      await tester.tap(find.text('My orders'));
      await tester.pumpAndSettle();
      expect(find.byType(CustomerOrders), findsOneWidget);
      expect(find.byType(CustomerCart), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('a service name of one word stays whole on a narrow phone', (
    tester,
  ) async {
    tester.view
      ..physicalSize = const Size(320, 640)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    appLanguage.value = AppLanguage.en;
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    for (final name in ['Restaurants', 'Supermarket']) {
      final word = tester.renderObject<RenderParagraph>(find.text(name));
      final parts = word.getBoxesForSelection(
        TextSelection(baseOffset: 0, extentOffset: name.length),
      );
      expect(parts, hasLength(1), reason: name);
      expect(tester.getSize(find.text(name)).height, lessThan(20));
      // As wide as its tile at most: (320 - 2 × 16 - 3 × 10) / 4.
      expect(tester.getRect(find.text(name)).width, lessThanOrEqualTo(64.5));
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('a signed-in customer account reads in English', (tester) async {
    appLanguage.value = AppLanguage.en;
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
    expect(direction(tester), TextDirection.ltr);
    expect(find.text('Search for a restaurant or a dish…'), findsOneWidget);
    await tester.tap(find.text('Account'));
    await tester.pumpAndSettle();
    expect(find.text('Test Customer'), findsOneWidget);
    expect(find.byType(CustomerAccount), findsOneWidget);
    expect(find.text('Share the code'), findsOneWidget);
    expect(arabicOnScreen(tester), isEmpty);
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('language-switch')),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('My addresses'), findsOneWidget);
    expect(arabicOnScreen(tester), isEmpty);
    await switchLanguage(tester);
    expect(appLanguage.value, AppLanguage.ar);
    expect(direction(tester), TextDirection.rtl);
  });
}
