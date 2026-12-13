import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_customer/main.dart';

void main() {
  testWidgets('RTL home fits small Android and search has an empty state', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    expect(
      Directionality.of(tester.element(find.byType(TextField))),
      TextDirection.rtl,
    );
    expect(find.text('اختار منطقة التوصيل'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'قسم مش موجود');
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.textContaining('مفيش أقسام'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.textContaining('مفيش أقسام'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('location is explicitly demo and orders have no checkout', (
    tester,
  ) async {
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    await tester.tap(find.text('اختار منطقة التوصيل'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('منطقة تجريبية'));
    await tester.pumpAndSettle();
    expect(find.text('منطقة تجريبية'), findsOneWidget);
    await tester.tap(find.text('طلباتي'));
    await tester.pumpAndSettle();
    expect(find.text('لسه مفيش طلبات'), findsOneWidget);
    expect(find.text('ادفع'), findsNothing);
  });
  testWidgets('large Arabic text remains usable on narrow screens', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.6;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    // The header is quiet now: the first thing under it is the everyday categories, so that is what scrolls.
    // مخابز is a category the service row does not own, so it is the row that has to survive large text.
    await tester.scrollUntilVisible(
      find.text('مخابز'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(tester.takeException(), isNull);
  });
}
