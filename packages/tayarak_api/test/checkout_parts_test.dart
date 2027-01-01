// The pieces of the cart page (31 December 2026): the words for amounts, counts and times, and the sheet that asks when.
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/checkout_parts.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'total_line.dart' show option;

DeliverySlot at(String day, int hour, {bool available = true}) => DeliverySlot(
  startsAt: '${day}T${hour - 2}:00:00.000Z',
  day: day,
  from: '${'$hour'.padLeft(2, '0')}:00',
  to: '${'${hour + 1}'.padLeft(2, '0')}:00',
  available: available,
);

SlotList list(List<DeliverySlot> slots, {bool enabled = true}) =>
    SlotList.fromJson({
      'enabled': enabled,
      'slots': [
        for (final s in slots)
          {
            'startsAt': s.startsAt,
            'day': s.day,
            'from': s.from,
            'to': s.to,
            'available': s.available,
          },
      ],
    });

/// A page that opens the sheet and keeps its answers.
class Asker {
  Asker(this.load, {this.chosen});
  Future<SlotList> Function() load;
  DeliverySlot? chosen;
  final answers = <String?>[], gone = <bool>[];

  Future<void> open(WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        builder: (context, child) =>
            Directionality(textDirection: TextDirection.rtl, child: child!),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                final answer = await showTimeSheet(
                  context,
                  load: load,
                  shops: 1,
                  chosen: chosen,
                  onGone: gone.add,
                );
                if (answer != null) answers.add(answer.slot?.startsAt);
              },
              child: const Text('ask'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('ask'));
    await tester.pumpAndSettle();
  }
}

final done = find.descendant(
  of: find.byType(CheckoutSheet),
  matching: find.byType(FilledButton),
);

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test('whole pounds lose their zeros, and only those', () {
    expect(egpShort(19400), egp(19400).replaceAll('.00', ''));
    expect(egpShort(19400), contains('194\u2069'));
    expect(egpShort(2250), egp(2250));
    expect(egpShort(100000), contains('1,000\u2069'));
    expect(egpShort(-500), contains('-5\u2069'));
  });

  test('pieces are counted the Arabic way', () {
    expect([1, 2, 4, 11].map(piecesText), [
      'قطعة واحدة',
      'قطعتين',
      '4 قطع',
      '11 قطعة',
    ]);
  });

  test('a slot is said with its day and its hours of twelve', () {
    // 23:30 in Cairo on the last day of the year.
    final now = DateTime.utc(2026, 12, 31, 21, 30);
    expect(
      slotText(at('2026-12-31', 14), now: now),
      'النهاردة من 2:00 لـ 3:00 م',
    );
    expect(
      slotText(at('2027-01-01', 11), now: now),
      'بكرة من 11:00 ص لـ 12:00 م',
    );
    expect(
      slotText(at('2027-01-02', 9), now: now),
      'السبت 2 يناير من 9:00 لـ 10:00 ص',
    );
    // Half an hour later it is another day in Cairo.
    expect(
      slotDayName('2027-01-01', now: now.add(const Duration(minutes: 31))),
      'النهاردة',
    );
    expect(slotHours('23:00', '00:00'), '11:00 م لـ 12:00 ص');
    expect(slotHours('x', 'y'), 'x – y', reason: 'shown as it came');
    appLanguage.value = AppLanguage.en;
    expect(slotDayName('2027-01-01', now: now), 'Tomorrow');
  });

  testWidgets(
    'now at once, or a day, then a free hour, then the button that says it',
    (tester) async {
      const first = '2030-05-10', second = '2030-05-11';
      final asker = Asker(
        () async => list([
          at(first, 10),
          at(first, 11, available: false),
          at(second, 10),
        ]),
      );
      await asker.open(tester);
      expect(tester.widget<SheetOption>(option('دلوقتي')).on, isTrue);
      expect(done, findsNothing);
      await tester.tap(option('دلوقتي'));
      await tester.pumpAndSettle();
      expect(asker.answers, [null]);

      await asker.open(tester);
      await tester.tap(option('حدد ميعاد'));
      await tester.pumpAndSettle();
      expect(tester.widget<FilledButton>(done).onPressed, isNull);
      // A full hour is shown and cannot be chosen.
      await tester.tap(find.text('11:00 ص لـ 12:00 م، مليان'));
      await tester.pumpAndSettle();
      expect(tester.widget<FilledButton>(done).onPressed, isNull);
      await tester.tap(find.byKey(const ValueKey('day:$second')));
      await tester.pumpAndSettle();
      expect(find.text('11:00 ص لـ 12:00 م، مليان'), findsNothing);
      await tester.tap(find.byKey(ValueKey('slot:${at(second, 10).startsAt}')));
      await tester.pumpAndSettle();
      expect(find.text(slotText(at(second, 10))), findsOneWidget);
      await tester.tap(done);
      await tester.pumpAndSettle();
      expect(asker.answers, [null, at(second, 10).startsAt]);
      expect(asker.gone, isEmpty);
    },
  );

  testWidgets('where times are off only «دلوقتي» is left, and it says so', (
    tester,
  ) async {
    final asker = Asker(() async => list([], enabled: false));
    await asker.open(tester);
    await tester.tap(option('حدد ميعاد'));
    await tester.pumpAndSettle();
    expect(find.textContaining('تحديد ميعاد مش متاح دلوقتي'), findsOneWidget);
    expect(tester.widget<SheetOption>(option('دلوقتي')).on, isTrue);
    expect(done, findsNothing);
  });

  testWidgets(
    'a time chosen before that is gone is not kept; a failed read can be tried again',
    (tester) async {
      const day = '2030-05-10';
      var down = true;
      final asker = Asker(
        () async => down
            ? throw const ApiException(0, 'مفيش اتصال')
            : list([at(day, 10, available: false), at(day, 11)]),
        chosen: at(day, 10),
      );
      await asker.open(tester);
      expect(find.text('مفيش اتصال'), findsOneWidget);
      expect(asker.gone, isEmpty, reason: 'nobody knows yet');
      down = false;
      await tester.tap(find.text('جرّب تاني'));
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال'), findsNothing);
      expect(asker.gone, [true]);
      expect(tester.widget<FilledButton>(done).onPressed, isNull);

      // One that is still free is kept.
      final kept = Asker(() async => list([at(day, 11)]), chosen: at(day, 11));
      await tester.pumpWidget(const SizedBox());
      await kept.open(tester);
      await tester.tap(done);
      await tester.pumpAndSettle();
      expect(kept.answers, [at(day, 11).startsAt]);
      expect(kept.gone, isEmpty);
    },
  );

  testWidgets('no free hour at all says so', (tester) async {
    final asker = Asker(() async => list([]));
    await asker.open(tester);
    await tester.tap(option('حدد ميعاد'));
    await tester.pumpAndSettle();
    expect(find.textContaining('مفيش مواعيد متاحة'), findsOneWidget);
  });
}
