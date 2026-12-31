import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/ride_price.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

// The one control both apps use for the price of a personal ride. Synthetic amounts only.

void main() {
  test('the prices are whole pounds, then fives, inside the limits', () {
    expect(fareSteps(min: 2000, max: 3750, also: 2500), [
      for (var fare = 2000; fare <= 3700; fare += 100) fare,
    ]);
    // A suggested fare with piasters is there too, and no limit is passed.
    expect(fareSteps(min: 2160, max: 2450, also: 2350), [
      2200,
      2300,
      2350,
      2400,
    ]);
    expect(fareSteps(min: 8000, max: 15000, also: 10000).take(3), [
      8000,
      8500,
      9000,
    ]);
    // Raising from a price: the price itself is not a raise.
    expect(fareSteps(min: 2501, max: 2700, also: 2500), [2600, 2700]);
    expect(fareSteps(min: 3751, max: 3750, also: 3750), isEmpty);
  });

  for (final scale in [1.0, 2.0]) {
    testWidgets('moves by one step, stops at both ends, and fits at $scale', (
      t,
    ) async {
      t.view.physicalSize = const Size(320, 900);
      t.view.devicePixelRatio = 1;
      addTearDown(t.view.reset);
      final handle = t.ensureSemantics();
      final fares = fareSteps(min: 2400, max: 2600, also: 2500);
      var value = 2500;
      await t.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(scale)),
            child: Directionality(
              textDirection: TextDirection.rtl,
              child: child!,
            ),
          ),
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) => FareStepper(
                fares: fares,
                value: value,
                onChanged: (next) => setState(() => value = next),
                note: 'ملاحظة',
              ),
            ),
          ),
        ),
      );
      IconButton button(String words) => t.widget(
        find.ancestor(
          of: find.byTooltip(words),
          matching: find.byType(IconButton),
        ),
      );
      await t.tap(find.byTooltip('زوّد السعر'));
      await t.pump();
      expect(value, 2600);
      expect(find.text(egp(2600)), findsOneWidget);
      expect(button('زوّد السعر').onPressed, isNull, reason: 'the highest');
      await t.tap(find.byTooltip('قلّل السعر'));
      await t.pump();
      await t.tap(find.byTooltip('قلّل السعر'));
      await t.pump();
      expect(value, 2400);
      expect(button('قلّل السعر').onPressed, isNull, reason: 'the lowest');
      // The line moves it too, and says the price rather than a percentage.
      final line = find.semantics.byPredicate(
        (node) =>
            node.getSemanticsData().hasAction(SemanticsAction.increase) &&
            node.getSemanticsData().value == egp(2400),
      );
      expect(line, findsOne);
      t.semantics.performAction(line, SemanticsAction.increase);
      await t.pump();
      expect(value, 2500);
      await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(t, meetsGuideline(androidTapTargetGuideline));
      expect(t.takeException(), isNull);
      handle.dispose();
    });
  }
}
