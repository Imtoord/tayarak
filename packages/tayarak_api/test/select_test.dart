import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/ui.dart';

// The one drop-down of the apps (owner, 17 December 2026).
void main() {
  Widget host(Widget child) => MaterialApp(
    theme: tayarakTheme(),
    home: Scaffold(
      body: Padding(padding: const EdgeInsets.all(16), child: child),
    ),
  );

  testWidgets(
    'opens a sheet, ticks the chosen one, and gives back the choice',
    (t) async {
      String? picked;
      await t.pumpWidget(
        host(
          TayarakSelect<String>(
            initialValue: 'a',
            decoration: const InputDecoration(labelText: 'المنطقة'),
            options: const [
              SelectOption('a', 'ديروط'),
              SelectOption('b', 'أسيوط', subtitle: 'قريب'),
            ],
            onChanged: (value) => picked = value,
          ),
        ),
      );
      expect(find.text('ديروط'), findsOneWidget);
      await t.tap(find.byType(TayarakSelect<String>));
      await t.pumpAndSettle();
      expect(find.byIcon(Icons.check_circle), findsOneWidget);
      expect(find.text('قريب'), findsOneWidget);
      await t.tap(find.text('أسيوط'));
      await t.pumpAndSettle();
      expect(picked, 'b');
      expect(find.text('أسيوط'), findsOneWidget, reason: 'the field shows it');
      expect(find.byType(BottomSheet), findsNothing);
    },
  );

  testWidgets('searches when the list is long, and checks like a form field', (
    t,
  ) async {
    final form = GlobalKey<FormState>();
    await t.pumpWidget(
      host(
        Form(
          key: form,
          child: TayarakSelect<int>(
            decoration: const InputDecoration(labelText: 'رقم'),
            options: [
              for (var i = 1; i <= 9; i++) SelectOption(i, 'اختيار $i'),
            ],
            validator: (value) => value == null ? 'اختار رقم' : null,
            onChanged: (_) {},
          ),
        ),
      ),
    );
    expect(form.currentState!.validate(), isFalse);
    await t.pump();
    expect(find.text('اختار رقم'), findsOneWidget);
    await t.tap(find.byType(TayarakSelect<int>));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), '7');
    await t.pump();
    expect(find.text('اختيار 7'), findsOneWidget);
    expect(find.text('اختيار 1'), findsNothing);
    await t.tap(find.text('اختيار 7'));
    await t.pumpAndSettle();
    expect(
      find.text('اختار رقم'),
      findsNothing,
      reason: 'the red words leave with the choice, before the next press',
    );
    expect(form.currentState!.validate(), isTrue);
  });

  testWidgets('a field without onChanged cannot open', (t) async {
    await t.pumpWidget(
      host(
        TayarakSelect<String>(
          initialValue: 'a',
          options: const [
            SelectOption('a', 'واحد'),
            SelectOption('b', 'اتنين'),
          ],
        ),
      ),
    );
    await t.tap(find.byType(TayarakSelect<String>));
    await t.pumpAndSettle();
    expect(find.byType(BottomSheet), findsNothing);
  });
}
