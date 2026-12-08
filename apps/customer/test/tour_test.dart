import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_customer/l10n_en.dart';

import 'accessibility_test.dart' show answer, customerScreens;
import 'connected_test.dart' show logged;
import 'tour.dart';

void main() {
  contrastSelfTest();
  addEnglish(customerEnglish);
  tearDown(() => appLanguage.value = AppLanguage.ar);
  for (final MapEntry(key: name, value: build) in customerScreens.entries) {
    for (final language in AppLanguage.values) {
      final id = 'customer-${name.replaceAll(' ', '-')}-${language.name}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        final api = await logged(answer);
        await t.pumpWidget(tourApp(build(api), language: language));
        await t.pumpAndSettle();
        if (name == 'search') {
          await t.enterText(find.byType(TextField), 'عيش');
          await t.pump(const Duration(milliseconds: 400));
          await t.pumpAndSettle();
        }
        await checkScreen(t, id);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}

/// The contrast check itself: it must catch a pale text, and pass the brand's muted text on the canvas.
void contrastSelfTest() {
  testWidgets('contrast check catches pale text and passes the brand colours', (
    t,
  ) async {
    Widget page(Color color) => MaterialApp(
      theme: tayarakTheme(),
      home: Scaffold(
        body: Text('نص', style: TextStyle(color: color)),
      ),
    );
    await t.pumpWidget(page(const Color(0xFFBDBDBD)));
    expect(lowContrast(t), hasLength(1));
    await t.pumpWidget(page(tayarakMuted));
    expect(lowContrast(t), isEmpty);
    await t.pumpWidget(page(tayarakRed));
    expect(lowContrast(t), isEmpty);
  });
}
