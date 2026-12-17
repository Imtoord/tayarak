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
    await tester.scrollUntilVisible(
      find.text('طلباتك، بكل عناية'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('services and sections show on the first screen, in even rows', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(411, 914);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    final bar = tester.getTopLeft(find.text('حسابي')).dy - 30;
    for (final name in ['اطلب أي حاجة', 'محلات متنوعة', 'المزيد']) {
      expect(
        tester.getBottomLeft(find.text(name)).dy,
        lessThan(bar),
        reason: '$name needs no scrolling',
      );
    }
    double height(String name) => tester
        .getSize(
          find.ancestor(of: find.text(name), matching: find.byType(InkWell)),
        )
        .height;
    expect(height('محلات متنوعة'), height('صيدليات'));
    // The sections repeat no service card (owner review, 2026-12-17).
    expect(find.text('توصيل طرود'), findsNothing);
    expect(find.text('مطاعم'), findsNothing);
    // Rides are closed here: no tile for a service the area does not have.
    expect(find.text('مشوار شخصي'), findsNothing);
    expect(height('طلبات المطاعم'), height('توصيل طرد'));

    // The end of the page comes out from behind the bar.
    await tester.drag(find.byType(ListView).first, const Offset(0, -900));
    await tester.pumpAndSettle();
    expect(
      tester
          .getBottomLeft(
            find.text('السعر ووقت الوصول بيظهروا قبل تأكيد الطلب.'),
          )
          .dy,
      lessThan(bar),
    );
  });
  testWidgets('the parcel card opens the parcel service', (tester) async {
    tester.view.physicalSize = const Size(411, 914);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    await tester.tap(find.text('توصيل طرد'));
    await tester.pumpAndSettle();
    expect(find.text('سجّل دخولك علشان تبعت طرد.'), findsOneWidget);
  });
}
