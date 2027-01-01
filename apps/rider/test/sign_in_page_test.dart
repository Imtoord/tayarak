import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/email_account_screen.dart';
import 'package:tayarak_api/google_account.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/splash.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/l10n_en.dart';

/// The Rider's sign-in and one-page sign-up (owner, 1 January 2027).
void main() {
  setUpAll(() => addEnglish(riderEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  TayarakApi service(List<List<String>> areas) => TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('google/options')) {
        return http.Response('{"enabled":true,"clientId":"synthetic"}', 200);
      }
      if (!request.url.path.endsWith('sign-up/options')) {
        return http.Response('{}', 404);
      }
      return http.Response.bytes(
        utf8.encode(
          jsonEncode({
            'enabled': false,
            'regions': [
              for (final (i, vehicles) in areas.indexed)
                {'id': 'r$i', 'name': 'منطقة $i', 'vehicles': vehicles},
            ],
          }),
        ),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    }),
  );

  Future<void> show(
    WidgetTester t, {
    Size size = const Size(390, 844),
    double text = 1,
    List<List<String>> areas = const [
      ['MOTORCYCLE', 'BICYCLE', 'TUKTUK', 'CAR'],
    ],
  }) async {
    t.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = text;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    final api = service(areas);
    addTearDown(api.close);
    await t.pumpWidget(
      LanguageScope(
        builder: (context, language) => MaterialApp(
          theme: tayarakTheme(),
          locale: appLocale,
          supportedLocales: supportedAppLocales,
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: ConnectedRider(client: api),
        ),
      ),
    );
    await t.pumpAndSettle();
  }

  Future<void> join(WidgetTester t) async {
    final line = find.byKey(const ValueKey('join'));
    await t.ensureVisible(line);
    await t.pumpAndSettle();
    await t.tap(line);
    await t.pumpAndSettle();
  }

  testWidgets('shows the app mark, and the join line stands at the foot', (
    t,
  ) async {
    await show(t);
    expect(find.byType(TayarakMark), findsOneWidget);
    expect(find.byIcon(Icons.delivery_dining), findsNothing);
    final foot = t.getRect(find.byKey(const ValueKey('join')));
    expect(foot.bottom, closeTo(844, 1));
    expect(
      t.getRect(find.text('تسجيل الدخول')).bottom,
      lessThan(foot.top),
      reason: 'the whole form fits without scrolling',
    );
  });

  testWidgets('the names over the fields are said by the fields themselves', (
    t,
  ) async {
    final words = t.ensureSemantics();
    await show(t);
    for (final name in ['رقم الموبايل', 'كلمة المرور']) {
      expect(
        find.semantics.byPredicate(
          (node) =>
              node.label.contains(name) &&
              node.getSemanticsData().flagsCollection.isTextField,
        ),
        findsOne,
        reason: name,
      );
    }
    await expectLater(t, meetsGuideline(androidTapTargetGuideline));
    await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(t, meetsGuideline(textContrastGuideline));
    await join(t);
    await expectLater(t, meetsGuideline(androidTapTargetGuideline));
    await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
    words.dispose();
  });

  testWidgets('Google is under sign-in, and comes first on the sign-up page', (
    t,
  ) async {
    await show(t);
    final google = find.byType(GoogleButton);
    expect(
      t.getTopLeft(google).dy,
      greaterThan(t.getTopLeft(find.text('تسجيل الدخول')).dy),
    );
    await join(t);
    expect(
      t.getTopLeft(google).dy,
      lessThan(t.getTopLeft(find.byKey(const ValueKey('name'))).dy),
    );
    expect(find.text('أو اكتب بياناتك'), findsOneWidget);
  });

  testWidgets('a vehicle is one tap, and none chosen is said under the tiles', (
    t,
  ) async {
    await show(t);
    await join(t);
    await t.tap(find.text('إنشاء الحساب'));
    await t.pumpAndSettle();
    final tiles = find.byType(VehicleTiles);
    Finder said() => find.descendant(
      of: tiles,
      matching: find.text('الخانة دي مطلوبة', skipOffstage: false),
    );
    expect(said(), findsOneWidget);
    await t.ensureVisible(find.text('توك توك'));
    await t.pumpAndSettle();
    await t.tap(find.text('توك توك'));
    await t.pumpAndSettle();
    expect(said(), findsNothing);
    expect(t.state<FormFieldState<String>>(tiles).value, 'TUKTUK');
  });

  testWidgets(
    'with several areas the area comes first and brings its vehicles',
    (t) async {
      await show(
        t,
        size: const Size(390, 1400),
        areas: const [
          ['CAR', 'MOTORCYCLE'],
          ['BICYCLE'],
        ],
      );
      await join(t);
      expect(find.byType(VehicleTiles), findsNothing);
      await t.tap(find.byType(TayarakSelect<String>));
      await t.pumpAndSettle();
      await t.tap(find.text('منطقة 0'));
      await t.pumpAndSettle();
      expect(find.text('عربية'), findsOneWidget);
      expect(find.text('عجلة'), findsNothing);
      // The commonest first, on the right of the row, whatever order the service sends.
      expect(
        t.getCenter(find.text('موتوسيكل')).dx,
        greaterThan(t.getCenter(find.text('عربية')).dx),
      );
      expect(
        t.getTopLeft(find.text('منطقة 0')).dy,
        lessThan(t.getTopLeft(find.byType(VehicleTiles)).dy),
      );
    },
  );

  for (final language in AppLanguage.values) {
    for (final (size, text) in [
      (const Size(320, 568), 2.0),
      (const Size(360, 640), 1.3),
      (const Size(800, 1280), 1.0),
      (const Size(844, 390), 1.0),
    ]) {
      testWidgets(
        'nothing overflows: ${size.width.toInt()}x${size.height.toInt()}, text x$text, ${language.name}',
        (t) async {
          appLanguage.value = language;
          await show(t, size: size, text: text);
          expect(t.takeException(), isNull);
          await join(t);
          expect(t.takeException(), isNull);
          expect(find.byType(EmailAccountScreen), findsOneWidget);
          await t.scrollUntilVisible(
            find.byType(PasswordField),
            200,
            scrollable: find.byType(Scrollable).first,
          );
          expect(t.takeException(), isNull);
        },
      );
    }
  }
}
