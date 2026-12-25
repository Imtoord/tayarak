import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/live_signals.dart';
import 'package:tayarak_customer/main.dart';

void main() {
  testWidgets('the running app has one open line, and closes it with itself', (
    tester,
  ) async {
    expect(LiveSignals.current, isNull);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    expect(LiveSignals.current, isNotNull);
    expect(LiveSignals.current!.connected, isFalse, reason: 'signed out');
    await tester.pumpWidget(const SizedBox());
    expect(LiveSignals.current, isNull);
  });
  testWidgets(
    'RTL home fits small Android; signed out, search asks to sign in',
    (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(const TayarakCustomer());
      await tester.pumpAndSettle();
      expect(
        Directionality.of(tester.element(find.byKey(const Key('home-search')))),
        TextDirection.rtl,
      );
      expect(find.textContaining('اختار منطقة التوصيل'), findsWidgets);
      await tester.tap(find.byKey(const Key('home-search')));
      await tester.pumpAndSettle();
      expect(
        find.text('سجّل دخولك علشان تدوّر في محلات منطقتك ومنتجاتها.'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets('location is explicitly demo and orders have no checkout', (
    tester,
  ) async {
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('اختار منطقة التوصيل').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('منطقة تجريبية'));
    await tester.pumpAndSettle();
    expect(find.textContaining('منطقة تجريبية'), findsWidgets);
    await tester.tap(find.text('طلباتي'));
    await tester.pumpAndSettle();
    expect(find.text('لسه مفيش طلبات'), findsOneWidget);
    expect(find.text('ادفع'), findsNothing);
  });
  testWidgets('a guest who presses the delivery area can sign in from there', (
    tester,
  ) async {
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('اختار منطقة التوصيل').first);
    await tester.pumpAndSettle();
    expect(
      find.text('سجّل دخولك علشان تختار منطقتك وتشوف محلاتها.'),
      findsOneWidget,
    );
    await tester.tap(find.widgetWithText(FilledButton, 'تسجيل الدخول'));
    await tester.pumpAndSettle();
    expect(find.text('أهلاً بيك في طيارك'), findsOneWidget);
  });
  testWidgets('the title of every tab stands at the same height', (
    tester,
  ) async {
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    final heights = <double>{};
    for (final (label, title) in [
      ('عروض', 'العروض'),
      ('طلباتي', 'طلباتي'),
      ('حسابي', 'حسابي'),
    ]) {
      await tester.tap(find.text(label).last);
      await tester.pumpAndSettle();
      heights.add(tester.getCenter(find.text(title).first).dy);
    }
    expect(heights, hasLength(1));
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
      find.text('عايز تاكل إيه؟'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'eight services in two rows, the moving banner, and the food types, all on the first screen',
    (tester) async {
      tester.view.physicalSize = const Size(411, 914);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(const TayarakCustomer());
      await tester.pumpAndSettle();
      final bar = tester.getTopLeft(find.text('حسابي')).dy - 20;
      // Owner, 24 December 2026: every service of the app is on the home for everybody, a guest too.
      const first = ['مطاعم', 'سوبر ماركت', 'صيدليات', 'مشوار شخصي'],
          second = ['اطلب أي حاجة', 'توصيل طرد', 'مخابز', 'محلات متنوعة'];
      Set<double> tops(List<String> names) => {
        for (final name in names) tester.getTopLeft(find.text(name)).dy,
      };
      expect(tops(first), hasLength(1), reason: 'one row');
      expect(tops(second), hasLength(1), reason: 'one row');
      expect(tops(first).single, lessThan(tops(second).single));
      for (final name in [...first, ...second, 'عايز تاكل إيه؟', 'مشويات']) {
        expect(
          tester.getBottomLeft(find.text(name).first).dy,
          lessThan(bar),
          reason: '$name needs no scrolling',
        );
      }
      // Four tabs, home chosen; support lives in «حسابي» and each order.
      for (final tab in ['الرئيسية', 'عروض', 'طلباتي', 'حسابي']) {
        expect(find.text(tab), findsOneWidget, reason: tab);
      }
      expect(find.text('الدعم'), findsNothing);
    },
  );
  for (final (name, asks) in [
    ('مخابز', 'سجّل دخولك علشان تشوف المحلات المتاحة في منطقتك.'),
    ('محلات متنوعة', 'سجّل دخولك علشان تشوف المحلات المتاحة في منطقتك.'),
    ('صيدليات', 'سجّل دخولك علشان تكلّم صيدليات منطقتك.'),
  ]) {
    testWidgets('«$name» asks a guest to sign in', (tester) async {
      tester.view.physicalSize = const Size(411, 914);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(const TayarakCustomer());
      await tester.pumpAndSettle();
      await tester.tap(find.text(name));
      await tester.pumpAndSettle();
      expect(find.text(asks), findsOneWidget);
    });
  }
  testWidgets('the parcel tile opens the parcel service', (tester) async {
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
  testWidgets('a food type, signed out, asks to sign in first', (tester) async {
    tester.view.physicalSize = const Size(411, 914);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('home-cuisine-GRILL')));
    await tester.pumpAndSettle();
    expect(
      find.text('سجّل دخولك علشان تشوف المحلات المتاحة في منطقتك.'),
      findsOneWidget,
    );
  });
}
