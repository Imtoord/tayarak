/// Helpers for English-mode screen tests (roadmap F6.5). Not a test file itself.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';

final _arabic = RegExp(r'[\u0600-\u06FF]');

/// Switches to English for one test; Arabic comes back after it.
void useEnglish() {
  appLanguage.value = AppLanguage.en;
  addTearDown(() => appLanguage.value = AppLanguage.ar);
}

/// Pumps [screen] as the apps show it in English: English locale and left to right.
Future<void> showEnglish(WidgetTester tester, Widget screen) async {
  tester.view
    ..physicalSize = const Size(390, 2400)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: tayarakTheme(),
      locale: appLocale,
      supportedLocales: supportedAppLocales,
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      builder: (context, child) =>
          Directionality(textDirection: appTextDirection, child: child!),
      home: screen,
    ),
  );
  await tester.pumpAndSettle();
}

/// Visible texts that still hold Arabic once the [fromServer] fixture values are taken out.
List<String> arabicLeft(
  WidgetTester tester, {
  Set<String> fromServer = const {},
}) => [
  for (final widget in tester.widgetList<Text>(find.byType(Text)))
    if (_withoutServer(
      widget.data ?? widget.textSpan?.toPlainText() ?? '',
      fromServer,
    ).contains(_arabic))
      widget.data ?? widget.textSpan!.toPlainText(),
];

String _withoutServer(String text, Set<String> fromServer) {
  var rest = text;
  for (final value in fromServer) {
    rest = rest.replaceAll(value, '');
  }
  return rest;
}

/// The screen is in English: left to right and no Arabic beyond the server's own data.
void expectEnglish(
  WidgetTester tester,
  Finder screen, {
  Set<String> fromServer = const {},
}) {
  expect(Directionality.of(tester.element(screen)), TextDirection.ltr);
  expect(arabicLeft(tester, fromServer: fromServer), isEmpty);
}
