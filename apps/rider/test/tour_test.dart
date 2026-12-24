import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/l10n_en.dart';

import 'accessibility_test.dart' show answer;
import 'tour.dart';

void main() {
  addEnglish(riderEnglish);
  tearDown(() => appLanguage.value = AppLanguage.ar);
  const tabs = {
    'orders': 'الطلبات',
    'map': 'افتح الخريطة',
    'money': 'فلوسي',
    'account': 'حسابي',
  };
  for (final MapEntry(key: name, value: tab) in tabs.entries) {
    for (final language in AppLanguage.values) {
      final id = 'rider-$name-${language.name}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        final api = TayarakApi(
          base: Uri.parse('https://synthetic.example/api/'),
          transport: MockClient(answer),
        );
        await api.login(
          '+10000000000',
          'synthetic password',
          requiredRole: 'RIDER',
        );
        await t.pumpWidget(
          tourApp(ConnectedRider(client: api), language: language),
        );
        await t.pumpAndSettle();
        final refresh = find.byTooltip(tr('تحديث الرحلة والعروض'));
        if (refresh.evaluate().isNotEmpty) {
          await t.ensureVisible(refresh);
          await t.tap(refresh);
          await t.pumpAndSettle();
        }
        if (name == 'map') {
          final map = find.text(tr(tab));
          await t.scrollUntilVisible(
            map,
            300,
            scrollable: find.byType(Scrollable).first,
          );
          await t.ensureVisible(map);
          await t.pumpAndSettle();
          await t.tap(map);
          await t.pumpAndSettle();
          expect(find.byType(FlutterMap), findsOneWidget);
        } else {
          await t.tap(find.text(tr(tab)).last);
        }
        await t.pumpAndSettle();
        await checkScreen(t, id);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}
