import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/recently_viewed.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/main.dart';
import 'package:tayarak_customer/saved_area.dart';

import 'qa_1_0_0_test.dart' show Service, app;

/// The home on a phone that kept nothing.
Future<void> openHome(WidgetTester tester, Service service) async {
  tester.view
    ..physicalSize = const Size(390, 844)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  SavedArea.attach(
    service.api,
    SavedArea(service.api, storage: MemoryRecentStorage()),
  );
  await tester.pumpWidget(app(CustomerHome(client: service.api)));
  await tester.pumpAndSettle();
}

Future<void> close(WidgetTester tester, Service service) async {
  await tester.pumpWidget(const SizedBox());
  service.api.close();
}

Future<void> signInHere(WidgetTester tester) async {
  await tester.enterText(find.byType(TextFormField).first, '01000000000');
  await tester.enterText(find.byType(TextFormField).last, 'synthetic-password');
  await tester.tap(find.widgetWithText(FilledButton, 'تسجيل الدخول'));
  await tester.pumpAndSettle();
}

void main() {
  const enter = 'تسجيل الدخول أو حساب جديد', choose = 'اختار منطقتك';

  testWidgets('the home leads a guest to an account, then to an area', (
    tester,
  ) async {
    final service = Service();
    await openHome(tester, service);
    // On the first screen, without scrolling, and nothing about an area yet.
    expect(
      tester.getRect(find.text(enter)).bottom,
      lessThan(tester.getRect(find.text('حسابي')).top),
    );
    expect(find.text(choose), findsNothing);
    await tester.tap(find.text(enter));
    await tester.pumpAndSettle();
    expect(find.text('أهلاً بيك في طيارك'), findsOneWidget);
    await signInHere(tester);
    // Back on the home, with the one step that is left.
    expect(find.text(enter), findsNothing);
    await tester.tap(find.text(choose));
    await tester.pumpAndSettle();
    expect(find.byType(CustomerMarket), findsOneWidget);
    await close(tester, service);
  });

  testWidgets('the only area there is needs no choice', (tester) async {
    final service = Service()
      ..areas = const [
        {'id': 'r1', 'name': 'منطقة أولى'},
      ];
    await openHome(tester, service);
    await tester.tap(find.text(enter));
    await tester.pumpAndSettle();
    await signInHere(tester);
    expect(find.textContaining('منطقة أولى'), findsWidgets);
    expect(find.text(choose), findsNothing);
    expect(service.created, ['r1']);
    await close(tester, service);
  });

  testWidgets('an account with an area is asked for nothing', (tester) async {
    final service = Service()..regionOfCart = 'r1';
    await openHome(tester, service);
    await tester.tap(find.text(enter));
    await tester.pumpAndSettle();
    await signInHere(tester);
    expect(find.textContaining('منطقة أولى'), findsWidgets);
    expect(find.text(enter), findsNothing);
    expect(find.text(choose), findsNothing);
    await close(tester, service);
  });

  testWidgets('a guest who opened the account themselves stays there', (
    tester,
  ) async {
    final service = Service();
    await openHome(tester, service);
    await tester.tap(find.text('حسابي'));
    await tester.pumpAndSettle();
    await signInHere(tester);
    expect(find.text('عناويني'), findsOneWidget);
    await close(tester, service);
  });

  testWidgets('a guest who signs in from the offers comes back to them', (
    tester,
  ) async {
    final service = Service()..regionOfCart = 'r2';
    await openHome(tester, service);
    await tester.tap(find.text('عروض'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'تسجيل الدخول'));
    await tester.pumpAndSettle();
    await signInHere(tester);
    expect(find.text('العروض'), findsOneWidget);
    await tester.tap(find.text('الرئيسية'));
    await tester.pumpAndSettle();
    expect(find.textContaining('منطقة تانية'), findsWidgets);
    await close(tester, service);
  });
}
