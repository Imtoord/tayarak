import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/delivery_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/l10n_en.dart';

import 'connected_test.dart' show response;
import 'resilience_test.dart' show RiderService, press, tallPhone, trip;

final arabic = RegExp(r'[\u0600-\u06FF]');

/// The Rider app as main.dart builds it, with a test client.
Widget riderApp(TayarakApi api) => LanguageScope(
  builder: (context, language) => MaterialApp(
    locale: appLocale,
    supportedLocales: supportedAppLocales,
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    home: ConnectedRider(client: api),
  ),
);

/// Visible texts written by this app; the shared package is still being translated elsewhere.
List<String> appTexts(WidgetTester tester) {
  final shared = find.byWidgetPredicate(
    (w) =>
        w is SignInCard ||
        w is RiderRatingTile ||
        w is DeliveryEntry ||
        // The switch names the other language in that language on purpose.
        w.key == const ValueKey('language-switch'),
  );
  final inShared = find
      .descendant(of: shared, matching: find.byType(Text))
      .evaluate()
      .map((e) => e.widget)
      .toSet();
  return [
    for (final e in find.byType(Text).evaluate())
      if (!inShared.contains(e.widget))
        (e.widget as Text).data ?? (e.widget as Text).textSpan!.toPlainText(),
  ];
}

TextDirection direction(WidgetTester tester) =>
    Directionality.of(tester.element(find.byType(ListView).first));

TayarakApi fakeApi() => TayarakApi(
  base: Uri.parse('https://synthetic.example/api/'),
  transport: MockClient((request) async {
    final path = request.url.path;
    if (path.endsWith('login')) {
      return response({
        'accessToken': 'A' * 43,
        'expiresAt': DateTime.now()
            .add(const Duration(hours: 1))
            .toIso8601String(),
      });
    }
    if (path.endsWith('me')) {
      return response({
        'id': 'rider',
        'displayName': 'Test Rider',
        'role': 'RIDER',
      });
    }
    if (path.endsWith('rider/self')) {
      return response({
        'activeMasterOrderCount': 1,
        'rider': {'status': 'ACTIVE', 'online': true},
        'offers': [
          {
            'id': 'offer',
            'job': {'orderId': 'order-b'},
            'expiresAt': DateTime.now()
                .add(const Duration(minutes: 4))
                .toIso8601String(),
          },
        ],
      });
    }
    if (path.endsWith('rider/route')) return response(trip());
    return http.Response('{}', 404);
  }),
);

void main() {
  setUpAll(() => addEnglish(riderEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets(
    'signed out: the switch turns the first screen to English and back',
    (tester) async {
      final api = fakeApi();
      await tester.pumpWidget(riderApp(api));
      await tester.pump();
      expect(find.text('أهلاً بيك يا كابتن'), findsOneWidget);
      expect(direction(tester), TextDirection.rtl);

      await tester.tap(find.byKey(const ValueKey('language-switch')));
      await tester.pump();
      expect(appLanguage.value, AppLanguage.en);
      expect(direction(tester), TextDirection.ltr);
      expect(find.text('Welcome, Captain'), findsOneWidget);
      expect(find.text('Tayarak • Rider'), findsOneWidget);
      expect(appTexts(tester).where(arabic.hasMatch).toList(), isEmpty);

      await tester.tap(find.byKey(const ValueKey('language-switch')));
      await tester.pump();
      expect(appLanguage.value, AppLanguage.ar);
      expect(direction(tester), TextDirection.rtl);
      expect(find.text('أهلاً بيك يا كابتن'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'the titles the service writes for a stop read in English; a name stays as typed',
    (tester) async {
      tallPhone(tester);
      appLanguage.value = AppLanguage.en;
      for (final parcel in [false, true]) {
        final s = RiderService()
          ..offerOpen = false
          ..parcel = parcel;
        await s.api.login(
          '+10000000000',
          'test password 1',
          requiredRole: 'RIDER',
        );
        await tester.pumpWidget(
          KeyedSubtree(key: ValueKey(parcel), child: riderApp(s.api)),
        );
        await press(tester, find.byTooltip('Refresh trip and offers'));
        await press(tester, find.text('2 left'));
        expect(
          find.text(
            parcel
                ? 'Parcel delivery • \u2068منى\u2069'
                : 'Drop-off • Customer',
          ),
          findsOneWidget,
        );
        expect(
          appTexts(tester)
              .where((text) => !RegExp('كشري|شارع|منى').hasMatch(text))
              .where(arabic.hasMatch)
              .toList(),
          isEmpty,
        );
        await s.close(tester);
      }
      expect(stopTitle('نقطة الركوب'), 'Pickup point');
      expect(stopTitle('مكان استلام الطرد'), 'Parcel pickup point');
      expect(stopTitle('مخبز البركة'), 'مخبز البركة');
      expect(stopTitle(null), isNull);
    },
  );

  testWidgets('signed in: the trip, offers and tabs read in English', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 4000);
    addTearDown(tester.view.reset);
    final api = fakeApi();
    await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
    await tester.pumpWidget(riderApp(api));
    await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
    await tester.pumpAndSettle();
    expect(find.text('سلّم للعميل'), findsOneWidget);

    // Design v5: the language row lives in «حسابي».
    await tester.tap(find.text('حسابي'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('language-switch')),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(find.byKey(const ValueKey('language-switch')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('language-switch')));
    await tester.pumpAndSettle();
    expect(appLanguage.value, AppLanguage.en);
    await tester.tap(find.text('Orders'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Refresh trip and offers'));
    await tester.pumpAndSettle();
    expect(direction(tester), TextDirection.ltr);
    expect(find.textContaining('Test'), findsOneWidget);
    expect(find.text('Deliver to the customer'), findsOneWidget);
    expect(find.text('Accept order'), findsOneWidget);
    expect(
      find.text('New offer').evaluate().length +
          find.text('Available offers').evaluate().length,
      1,
    );
    expect(appTexts(tester).where(arabic.hasMatch).toList(), isEmpty);

    await tester.tap(find.text('My money'));
    await tester.pumpAndSettle();
    expect(appTexts(tester).where(arabic.hasMatch).toList(), isEmpty);
    await tester.tap(find.text('My account'));
    await tester.pumpAndSettle();
    expect(appTexts(tester).where(arabic.hasMatch).toList(), isEmpty);
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('language-switch')),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(find.byKey(const ValueKey('language-switch')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('language-switch')));
    await tester.pumpAndSettle();
    expect(appLanguage.value, AppLanguage.ar);
    expect(direction(tester), TextDirection.rtl);
    expect(find.text('الطلبات'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });
}
