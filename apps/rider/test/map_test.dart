import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_rider/main.dart';

void main() {
  testWidgets('rider map loads offline and explicit acceptance adds order C', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const RiderApp());
    await tester.pumpAndSettle();
    expect(find.textContaining('أهلاً بيك يا كابتن'), findsOneWidget);
    await tester.tap(find.text('جرّب محاكاة'));
    await tester.pumpAndSettle();
    expect(find.textContaining('DEMO • محاكاة فقط'), findsOneWidget);
    // The map takes the middle of the page, and a drag there moves the map: bring the offer up directly.
    await tester.ensureVisible(
      find.textContaining('قبول صريح', skipOffstage: false),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('قبول صريح'));
    await tester.pumpAndSettle();
    expect(find.text('تم القبول التجريبي وإضافة المحطات'), findsOneWidget);
    await tester.drag(find.byType(ListView), const Offset(0, 1200));
    await tester.pumpAndSettle();
    expect(find.textContaining('3 / 3'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    expect(tester.takeException(), isNull);
  });
}
