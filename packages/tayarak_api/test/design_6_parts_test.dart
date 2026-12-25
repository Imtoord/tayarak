import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';

import 'total_line.dart';

Future<void> show(
  WidgetTester tester,
  Widget child, {
  double width = 360,
  double text = 1,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 800);
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: tayarakTheme(),
      home: Directionality(
        textDirection: TextDirection.rtl,
        child: MediaQuery(
          data: MediaQueryData(
            size: Size(width, 800),
            textScaler: TextScaler.linear(text),
          ),
          child: Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: Align(alignment: Alignment.topCenter, child: child),
            ),
          ),
        ),
      ),
    ),
  );
}

void main() {
  testWidgets('the labels of the figures stay level beside a long amount', (
    tester,
  ) async {
    for (final text in [1.0, 1.4]) {
      await show(
        tester,
        const TileRow(
          children: [
            StatTile(value: '23.20 ج.م', label: 'هتكسب', good: true),
            StatTile(value: '1,007.00 ج.م', label: 'ادفع للمحلات'),
            StatTile(value: '21,036.00 ج.م', label: 'خُد من العميل'),
          ],
        ),
        width: 320,
        text: text,
      );
      final tops = {
        for (final label in ['هتكسب', 'ادفع للمحلات', 'خُد من العميل'])
          tester.getTopLeft(find.text(label)).dy,
      };
      expect(tops, hasLength(1));
      expect(tester.takeException(), isNull);
    }
  });
  test('the branch line does not say the shop name again', () {
    const shop = 'مطعم أبو علي';
    expect(branchNote(shop, '$shop - الفرع الرئيسي'), 'الفرع الرئيسي');
    expect(branchNote(shop, '$shop فرع المحطة'), 'فرع المحطة');
    expect(branchNote(shop, 'فرع المحطة'), 'فرع المحطة');
    expect(branchNote(shop, shop), isNull);
    expect(branchNote(shop, '$shop - '), isNull);
    expect(branchNote(shop, ''), isNull);
    expect(branchNote(shop, null), isNull);
    expect(branchNote('', 'فرع المحطة'), 'فرع المحطة');
    expect(branchNote('أبو علي', 'أبو عليوة'), 'أبو عليوة');
    expect(shopPlace(shop, '$shop - الفرع الرئيسي'), '$shop • الفرع الرئيسي');
    expect(shopPlace(shop, shop), shop);
    expect(shopPlace('', 'فرع المحطة'), 'فرع المحطة');
  });
  test('a length of time takes the word its number asks for', () {
    expect([1, 2, 3, 10, 11, 60, 103].map(minutesText), [
      'دقيقة',
      'دقيقتين',
      '3 دقايق',
      '10 دقايق',
      '11 دقيقة',
      '60 دقيقة',
      '103 دقايق',
    ]);
    expect([1, 2, 8, 22].map(secondsText), [
      'ثانية',
      'ثانيتين',
      '8 ثواني',
      '22 ثانية',
    ]);
    expect([1, 2, 5, 24].map(hoursText), [
      'ساعة',
      'ساعتين',
      '5 ساعات',
      '24 ساعة',
    ]);
    expect([1, 2, 7, 14].map(daysText), ['يوم', 'يومين', '7 أيام', '14 يوم']);
    appLanguage.value = AppLanguage.en;
    addTearDown(() => appLanguage.value = AppLanguage.ar);
    expect([1, 2, 5, 12].map(minutesText), [
      '1 min',
      '2 min',
      '5 min',
      '12 min',
    ]);
    expect([1, 7].map(daysText), ['1 day', '7 days']);
  });
  test('a distance is in metres under a kilometre', () {
    expect(distanceText(0), 'أقل من 10 متر');
    expect(distanceText(637), '640 متر');
    expect(distanceText(994), '990 متر');
    expect(distanceText(996), '1.0 كم');
    expect(distanceText(3640), '3.6 كم');
    appLanguage.value = AppLanguage.en;
    addTearDown(() => appLanguage.value = AppLanguage.ar);
    expect(distanceText(637), '640 m');
    expect(distanceText(3640), '3.6 km');
  });
  group('a line of money', () {
    testWidgets(
      'a total puts its words at the start and its amount at the end',
      (tester) async {
        await show(
          tester,
          const TotalLine('هتدفع عند الاستلام 120 جنيه', amount: '120 جنيه'),
        );
        expect(totalLine('هتدفع عند الاستلام', '120 جنيه'), findsOneWidget);
        final words = tester.getRect(find.text('هتدفع عند الاستلام'));
        final amount = tester.getRect(find.textContaining('120 جنيه'));
        expect(words.right, 344);
        expect(amount.left, 16);
      },
    );

    testWidgets('a total whose sentence has no such amount stays whole', (
      tester,
    ) async {
      await show(
        tester,
        const TotalLine('الإجمالي لسه بيتحسب', amount: '120 جنيه'),
      );
      expect(find.text('الإجمالي لسه بيتحسب'), findsOneWidget);
    });

    for (final text in [1.0, 2.0]) {
      testWidgets('a Rider line keeps its amount at the far end at $text', (
        tester,
      ) async {
        await show(
          tester,
          const KvLine(label: 'التوصيل', value: '35 جنيه'),
          width: 320,
          text: text,
        );
        expect(tester.takeException(), isNull);
        expect(tester.getRect(find.text('35 جنيه')).left, 16);
        expect(tester.getRect(find.text('التوصيل')).right, 304);
      });
    }
  });

  group('two buttons', () {
    Widget pair(String first, String second) => ButtonRow(
      children: [
        FilledButton(onPressed: () {}, child: Text(first)),
        OutlinedButton(onPressed: () {}, child: Text(second)),
      ],
    );

    testWidgets('stand side by side with the same width when they fit', (
      tester,
    ) async {
      await show(tester, pair('موافق', 'لأ'));
      final a = tester.getRect(find.byType(FilledButton));
      final b = tester.getRect(find.byType(OutlinedButton));
      expect(a.center.dy, b.center.dy);
      expect(a.width, moreOrLessEquals(b.width, epsilon: 1));
      expect(a.right, greaterThan(b.right), reason: 'the first starts the row');
    });

    testWidgets('go one under the other when the words need the room', (
      tester,
    ) async {
      await show(
        tester,
        pair('موافق على المنتج البديل', 'لأ، شيله من الطلب'),
        width: 320,
        text: 2,
      );
      expect(tester.takeException(), isNull);
      final a = tester.getRect(find.byType(FilledButton));
      final b = tester.getRect(find.byType(OutlinedButton));
      expect(b.top, greaterThanOrEqualTo(a.bottom));
      expect(a.width, 288);
    });
  });

  testWidgets('one line of words gets smaller and is never broken', (
    tester,
  ) async {
    await show(
      tester,
      const SizedBox(
        width: 60,
        child: OneLine('المشاوير', style: TextStyle(fontSize: 14)),
      ),
      text: 2,
    );
    final box = tester.getRect(find.byType(OneLine));
    expect(box.width, lessThanOrEqualTo(60));
    final paragraph = tester.widget<Text>(find.text('المشاوير'));
    expect((paragraph.maxLines, paragraph.softWrap), (1, false));
  });

  testWidgets('a field counts letters only near its limit', (tester) async {
    await show(
      tester,
      const TextField(maxLength: 10, buildCounter: lateCounter),
    );
    await tester.enterText(find.byType(TextField), 'ا' * 7);
    await tester.pump();
    expect(find.textContaining('باقي'), findsNothing);
    await tester.enterText(find.byType(TextField), 'ا' * 8);
    await tester.pump();
    expect(find.text('باقي 2 حرف'), findsOneWidget);
  });

  testWidgets('a consent answers from its words too', (tester) async {
    bool? answer;
    await show(
      tester,
      ConsentRow(
        value: false,
        text: 'راجعت المبلغ وموافق',
        onChanged: (v) => answer = v,
      ),
    );
    await tester.tap(find.text('راجعت المبلغ وموافق'));
    expect(answer, isTrue);
  });

  group('progress', () {
    const labels = ['اتأكد', 'بيتجهز', 'في الطريق', 'وصل'];
    Widget bars(int done) => ProgressBars(total: 4, done: done, labels: labels);

    testWidgets('every step has its name with ordinary text', (tester) async {
      await show(tester, bars(2));
      for (final label in labels) {
        expect(find.text(label), findsOneWidget);
      }
    });

    testWidgets('only the step of now is named with large text', (
      tester,
    ) async {
      await show(tester, bars(3), width: 320, text: 2);
      expect(tester.takeException(), isNull);
      expect(find.text('في الطريق'), findsOneWidget);
      expect(find.text('بيتجهز'), findsNothing);
    });

    testWidgets('no step is named before the first one', (tester) async {
      await show(tester, bars(0), text: 2);
      expect(tester.takeException(), isNull);
      for (final label in labels) {
        expect(find.text(label), findsNothing);
      }
    });
  });

  group('days', () {
    test('a period ends on the day before the midnight that closes it', () {
      const closes = '2026-12-11T22:00:00.000Z'; // 12 December 00:00 in Cairo
      expect(serverDay(closes, 'x', end: true), '11 ديسمبر 2026');
      expect(serverDay(closes, 'x'), '12 ديسمبر 2026');
    });

    test('a day that cannot be read keeps the words the server sent', () {
      expect(serverDay(null, '2026-12-05 00:00'), '2026-12-05 00:00');
      expect(serverDay('soon', '2026-12-05 00:00'), '2026-12-05 00:00');
    });

    test('a span says the month and the year once', () {
      DateTime at(String s) => DateTime.parse('${s}T12:00:00Z');
      expect(
        cairoDays(at('2026-12-05'), at('2026-12-11')),
        '5 – 11 ديسمبر 2026',
      );
      expect(
        cairoDays(at('2026-11-28'), at('2026-12-04')),
        '28 نوفمبر – 4 ديسمبر 2026',
      );
      expect(
        cairoDays(at('2026-12-28'), at('2027-01-03')),
        '28 ديسمبر 2026 – 3 يناير 2027',
      );
      expect(cairoDays(at('2026-12-05'), at('2026-12-05')), '5 ديسمبر 2026');
    });
  });

  test('a count is written the way Arabic says it', () {
    expect(productsText(1), 'منتج واحد');
    expect(productsText(2), 'منتجين');
    expect(productsText(3), '3 منتجات');
    expect(productsText(10), '10 منتجات');
    expect(productsText(11), '11 منتج');
    expect(productsText(100), '100 منتج');
    expect(productsText(103), '103 منتجات');
    expect(restaurantsText(2), 'مطعمين');
    expect(offersText(4), '4 عروض');
    expect(shopsText(12), '12 محل');
    expect(andMore('عيش', 0), 'عيش');
    expect(andMore('عيش', 1), '\u2068عيش\u2069 وحاجة تانية');
    expect(andMore('عيش', 2), '\u2068عيش\u2069 وحاجتين تانيين');
    expect(andMore('عيش', 4), '\u2068عيش\u2069 و4 حاجات تانية');
    expect(andMore('عيش', 11), '\u2068عيش\u2069 و11 حاجة تانية');
  });

  testWidgets('a page title without actions takes the whole line', (
    tester,
  ) async {
    await show(
      tester,
      const RiderPageBar(title: 'كشف الحساب'),
      width: 320,
      text: 2,
    );
    expect(tester.takeException(), isNull);
    expect(
      tester.getRect(find.text('كشف الحساب')).height,
      lessThan(24 * 2 * 1.3 + 2),
      reason: 'one line',
    );
  });
}
