import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/checkout_parts.dart';
import 'package:tayarak_api/ui.dart';

/// The bill's last line: these words at its start and this amount at its end, in one row.
Finder totalLine(String words, String amount) => find.byWidgetPredicate(
  (w) => switch (w) {
    KvRow(total: true) => w.label == words && w.value.contains(amount),
    BillLine(total: true) =>
      w.label == words && (w.amount?.contains(amount) ?? false),
    _ => false,
  },
  description: 'the total line «$words» $amount',
);

/// The row of the cart page that asks [label], and the answer on it.
Finder decision(String label) => find.widgetWithText(DecisionRow, label);
String? answer(WidgetTester tester, String label) =>
    tester.widget<DecisionRow>(decision(label)).value;

/// Opens the row that asks [label] and taps [choice] in its sheet.
Future<void> pick(WidgetTester tester, String label, Finder choice) async {
  await openRow(tester, label);
  await tester.ensureVisible(choice);
  await tester.tap(choice);
  await tester.pumpAndSettle();
}

Future<void> openRow(WidgetTester tester, String label) async {
  await tester.ensureVisible(decision(label));
  await tester.pumpAndSettle();
  await tester.tap(decision(label));
  await tester.pumpAndSettle();
}

/// A choice inside the open sheet.
Finder option(String label) => find.widgetWithText(SheetOption, label);
