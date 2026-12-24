import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/rider_design.dart' show RiderHeader;

import 'device_position_test.dart' show FakeSource, at;
import 'qa_1_0_0_test.dart' show backgroundAndBack;
import 'resilience_test.dart' show RiderService, press;
import 'trip_map_test.dart' show phone;

/// What a Rider has to see is on the screen of a small phone, not somewhere below or above it. The app's own font gives
/// the heights of a real phone.
void main() {
  setUpAll(() async {
    final cairo = FontLoader('Cairo')
      ..addFont(rootBundle.load('assets/Cairo.ttf'));
    await cairo.load();
  });

  /// [what] is on the screen whole: under the header and above the tabs.
  void expectInView(WidgetTester tester, Finder what) {
    expect(what, findsOneWidget);
    final rect = tester.getRect(what);
    expect(
      rect.top,
      greaterThanOrEqualTo(tester.getRect(find.byType(RiderHeader)).bottom),
    );
    expect(
      rect.bottom,
      lessThanOrEqualTo(tester.getRect(find.byType(RiderNavBar)).top),
    );
  }

  final pill = find.byIcon(Icons.notifications_active_outlined);
  final tag = find.text('عرض جديد');
  final accept = find.widgetWithText(FilledButton, 'اقبل الطلب');

  testWidgets('the pill about a waiting offer leads to its accept button', (
    tester,
  ) async {
    phone(tester, const Size(360, 800));
    final s = RiderService()..figures = true;
    await s.show(tester, map: true);
    await tester.tap(pill);
    await tester.pumpAndSettle();
    expectInView(tester, tag);
    expectInView(tester, accept);
    await s.close(tester);
  });

  testWidgets(
    'a notice leads to its own offer among the others, from any tab',
    (tester) async {
      phone(tester, const Size(360, 800));
      final s = RiderService()
        ..figures = true
        ..earlier = ['محل أول', 'محل تاني'];
      await s.show(tester);
      for (final from in ['الطلبات', 'حسابي']) {
        await tester.tap(
          find.descendant(
            of: find.byType(RiderNavBar),
            matching: find.text(from),
          ),
        );
        await tester.pumpAndSettle();
        if (from == 'حسابي') {
          await press(tester, find.text('الإشعارات').first);
        } else {
          await tester.tap(find.byTooltip('إشعارات الطلبات'));
          await tester.pumpAndSettle();
        }
        await tester.tap(find.text('عرض توصيل جديد'));
        await tester.pumpAndSettle();
        // The order of the notice has no shop's name here; the two before it have, and are above the visible part.
        expect(find.text('محل تاني').hitTestable(), findsNothing, reason: from);
        expectInView(tester, tag.hitTestable());
        expectInView(
          tester,
          find.descendant(
            of: find.ancestor(
              of: tag.hitTestable(),
              matching: find.byType(RiderPanel),
            ),
            matching: accept,
          ),
        );
      }
      // Taken by somebody else meanwhile: the list from its top, not another shop's offer.
      s.offerOpen = false;
      await tester.tap(find.byTooltip('إشعارات الطلبات'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('عرض توصيل جديد'));
      await tester.pumpAndSettle();
      expectInView(tester, find.text('الرحلة الشغالة'));
      await s.close(tester);
    },
  );

  testWidgets(
    'with large text on a small phone the notice leads to the top of the offer',
    (tester) async {
      phone(tester, const Size(320, 568));
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final s = RiderService();
      await s.show(tester);
      await tester.tap(find.byTooltip('إشعارات الطلبات'));
      await tester.pumpAndSettle();
      await press(tester, find.text('عرض توصيل جديد'));
      expectInView(tester, tag);
      await s.close(tester);
    },
  );

  for (final (name, set, answer, reason) in [
    (
      'the service cannot take it',
      (RiderService s) => s.accept = 503,
      'اقبل الطلب',
      'الخدمة',
    ),
    (
      'another Rider took it',
      (RiderService s) => s
        ..accept = 409
        ..acceptMessage = 'Another Rider already took this order'
        ..offerOpen = false,
      'اقبل الطلب',
      'مندوب تاني',
    ),
    (
      'the answer was lost',
      (RiderService s) => s.dropAnswer = true,
      'اقبل الطلب',
      'مفيش اتصال بالخدمة',
    ),
    (
      'refusing it fails',
      (RiderService s) => s
        ..reject = 409
        ..offerOpen = false,
      'مش هقدر',
      'البيانات اتغيّرت',
    ),
  ]) {
    testWidgets('the reason is on the screen when $name', (tester) async {
      phone(tester, const Size(360, 640));
      final s = RiderService();
      await s.show(tester);
      await tester.dragUntilVisible(
        find.text(answer),
        find.byType(ListView),
        const Offset(0, -100),
      );
      set(s);
      await press(tester, find.text(answer));
      expectInView(
        tester,
        find.ancestor(
          of: find.textContaining(reason),
          matching: find.byType(Notice),
        ),
      );
      await s.close(tester);
    });
  }

  testWidgets(
    'an order cancelled after its pickup is said on the closed sheet and on the card, with the way to its steps',
    (tester) async {
      phone(tester, const Size(360, 640));
      final s = RiderService()
        ..offerOpen = false
        ..paid = true;
      await s.show(
        tester,
        map: true,
        gps: FakeSource()..first = at(27.55, 30.8),
      );
      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      await tester.tapAt(tester.getTopLeft(find.byType(StepChips)));
      await tester.pumpAndSettle();
      expect(find.text('سلّم للعميل'), findsOneWidget);
      expect(find.text('رايح للعميل'), findsOneWidget);
      expect(find.textContaining('سلّمت وحصّلت'), findsNothing);
      s
        ..orderStatus = 'CANCELLATION_REQUESTED'
        ..roadState = 'FROZEN';
      await s.refresh(tester);
      expect(find.text('الطلب اتلغى').hitTestable(), findsNWidgets(2));
      expect(find.text('سلّم للعميل'), findsNothing);
      expect(find.text('رايح للعميل'), findsNothing);
      expect(find.textContaining('شارع البحر'), findsNothing);
      final way = find.text('الطلب اتلغى • شوف تعمل إيه');
      expect(way.hitTestable(), findsOneWidget);
      await tester.tap(way);
      await tester.pumpAndSettle();
      expect(find.byType(RiderLiveScreen), findsOneWidget);
      await s.close(tester);
    },
  );

  testWidgets(
    'with large text the reason is on the screen in the trip\'s sheet too',
    (tester) async {
      phone(tester, const Size(360, 640));
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final s = RiderService()..offerOpen = false;
      await s.show(tester, map: true);
      s.noNetwork = true;
      await press(tester, find.text('دفعت واستلمت الطلب'));
      await press(tester, find.text('أيوه'));
      final notice = tester.getRect(
        find.ancestor(
          of: find.textContaining('مفيش اتصال بالخدمة'),
          matching: find.byType(Notice),
        ),
      );
      expect(notice.top, greaterThan(320));
      expect(
        notice.top + 48,
        lessThan(tester.getRect(find.byType(RiderNavBar)).top),
      );
      await s.close(tester);
    },
  );
}
