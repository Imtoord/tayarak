import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_kit.dart';

/// Reads the page now, as the Rider can: a pull on the list, or, over the trip's map, leaving the app and coming back.
/// Like the tap it stands for, it does not wait for the answer.
Future<void> readPage(WidgetTester tester) async {
  final list = find.byType(RefreshIndicator);
  if (list.evaluate().isNotEmpty) {
    // ignore: discarded_futures
    tester.state<RefreshIndicatorState>(list).show();
    // The indicator comes down first, and asks then.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    return;
  }
  for (final state in const [
    AppLifecycleState.inactive,
    AppLifecycleState.hidden,
    AppLifecycleState.paused,
    AppLifecycleState.hidden,
    AppLifecycleState.inactive,
    AppLifecycleState.resumed,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
}

/// One of the three tabs, by its name.
Future<void> openTab(WidgetTester tester, String name) async {
  await tester.tap(
    find.descendant(
      of: find.byType(RiderNavBar),
      matching: find.text(tr(name)),
    ),
  );
  await tester.pumpAndSettle();
}

/// The notices, from «حسابي».
Future<void> openNotices(WidgetTester tester) async {
  await openTab(tester, 'حسابي');
  final row = find.text(tr('الإشعارات'));
  await tester.scrollUntilVisible(
    row,
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.ensureVisible(row);
  await tester.pumpAndSettle();
  await tester.tap(row);
  await tester.pumpAndSettle();
}

/// The switch for receiving orders, on «حسابي».
Future<void> switchWork(WidgetTester tester) async {
  await openTab(tester, 'حسابي');
  final one = find.byType(Switch);
  await tester.scrollUntilVisible(
    one,
    -200,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.ensureVisible(one);
  await tester.pumpAndSettle();
  await tester.tap(one);
  await tester.pumpAndSettle();
}
