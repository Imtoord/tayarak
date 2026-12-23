import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/slot_picker.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

// Directive F10.7: the slot picker and the reschedule action. Synthetic data only.
http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: Scaffold(body: SingleChildScrollView(child: screen)),
);

Json slot(String startsAt, String day, String from, String to, bool free) => {
  'startsAt': startsAt,
  'endsAt': startsAt,
  'day': day,
  'from': from,
  'to': to,
  'available': free,
};

final slots = {
  'enabled': true,
  'timeZone': 'Africa/Cairo',
  'slotMinutes': 60,
  'slots': [
    slot('2026-12-10T08:00:00.000Z', '2026-12-10', '10:00', '11:00', true),
    slot('2026-12-10T09:00:00.000Z', '2026-12-10', '11:00', '12:00', false),
    slot('2026-12-11T08:00:00.000Z', '2026-12-11', '10:00', '11:00', true),
  ],
};

Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('auth/me')) {
        return json({'id': 'me', 'role': 'CUSTOMER', 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

void main() {
  test('names the Cairo day in Egyptian Arabic', () {
    expect(slotDayLabel('2026-12-10'), 'الخميس 10/12');
    expect(slotDayLabel('2026-12-13'), 'الحد 13/12');
    expect(
      scheduledLabel('2026-12-11', '14:00'),
      'مجدول لـ الجمعة 11/12 الساعة 14:00',
    );
  });

  testWidgets('groups slots by day and never lets a full slot be chosen', (
    tester,
  ) async {
    final list = SlotList.fromJson(slots);
    final picked = <String>[];
    await tester.pumpWidget(
      app(
        SlotPicker(
          slots: list.slots,
          selected: null,
          onChanged: (s) => picked.add(s.startsAt),
        ),
      ),
    );
    expect(find.text('الخميس 10/12'), findsOneWidget);
    expect(find.text('الجمعة 11/12'), findsOneWidget);
    expect(find.text('11:00 • مليان'), findsOneWidget);
    final full = tester.widget<ChoicePill>(
      find.byKey(const ValueKey('slot:2026-12-10T09:00:00.000Z')),
    );
    expect(full.onTap, isNull);
    await tester.tap(find.text('11:00 • مليان'));
    await tester.tap(
      find.byKey(const ValueKey('slot:2026-12-11T08:00:00.000Z')),
    );
    await tester.pump();
    expect(picked, ['2026-12-11T08:00:00.000Z']);
    expect(
      find.bySemanticsLabel('الخميس 10/12 من 11:00 لـ 12:00، مليان'),
      findsOneWidget,
    );
  });

  testWidgets(
    '"now" by default; "pick a time" loads the slots or says it is off',
    (tester) async {
      final choices = <({bool later, String? slot})>[];
      var enabled = true;
      await tester.pumpWidget(
        app(
          DeliveryTimeChoice(
            load: () async =>
                SlotList.fromJson(enabled ? slots : {'enabled': false}),
            onChanged: choices.add,
          ),
        ),
      );
      expect(find.text('دلوقتي'), findsOneWidget);
      expect(find.byType(SlotPicker), findsNothing);
      await tester.tap(find.text('حدد ميعاد'));
      await tester.pumpAndSettle();
      expect(find.byType(SlotPicker), findsOneWidget);
      expect(choices.last, (later: true, slot: null));
      await tester.tap(find.text('10:00 – 11:00').first);
      await tester.pump();
      expect(choices.last, (later: true, slot: '2026-12-10T08:00:00.000Z'));
      await tester.tap(find.text('دلوقتي'));
      await tester.pumpAndSettle();
      expect(choices.last, (later: false, slot: null));
      expect(find.byType(SlotPicker), findsNothing);
      enabled = false;
      await tester.tap(find.text('حدد ميعاد'));
      await tester.pumpAndSettle();
      expect(find.textContaining('تحديد ميعاد مش متاح دلوقتي'), findsOneWidget);
      expect(choices.last, (later: false, slot: null), reason: 'only now');
    },
  );

  testWidgets(
    'a chosen time that is gone when the choice is drawn again is not kept; a failed read can be tried again',
    (tester) async {
      final choices = <({bool later, String? slot})>[];
      var down = true;
      await tester.pumpWidget(
        app(
          DeliveryTimeChoice(
            later: true,
            // Full in the fresh list.
            slot: '2026-12-10T09:00:00.000Z',
            load: () async => down
                ? throw const ApiException(0, 'مفيش اتصال')
                : SlotList.fromJson(slots),
            onChanged: choices.add,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال'), findsOneWidget);
      expect(choices.last, (later: true, slot: null));
      down = false;
      await tester.tap(find.text('حدد ميعاد'));
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال'), findsNothing);
      expect(find.byType(SlotPicker), findsOneWidget);

      choices.clear();
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        app(
          DeliveryTimeChoice(
            later: true,
            slot: '2026-12-10T09:00:00.000Z',
            load: () async => SlotList.fromJson(slots),
            onChanged: choices.add,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(choices, [(later: true, slot: null)]);
    },
  );

  testWidgets('shows the scheduled time and moves it to another free slot', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3000);
    addTearDown(tester.view.reset);
    final posts = <Json>[];
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('live/customer/orders')) {
        return json([
          {
            'id': 'order1',
            'status': 'PENDING_CONFIRMATION',
            'version': 4,
            'createdAt': '2026-12-06T10:00:00.000Z',
            'destinationText': 'عنوان تجريبي',
            'deliveryFeePiasters': 1500,
            'toPayPiasters': 3500,
            'scheduledFor': '2026-12-10T08:00:00.000Z',
            'dispatchAt': DateTime.now()
                .toUtc()
                .add(const Duration(days: 3))
                .toIso8601String(),
            'scheduledLocal': {'day': '2026-12-10', 'time': '10:00'},
            'scheduleIssue': null,
            'vendorOrders': [
              {
                'id': 'v1',
                'status': 'PENDING',
                'version': 0,
                'itemTotalPiasters': 2000,
                'branch': {
                  'label': 'فرع تجريبي',
                  'addressText': 'عنوان',
                  'vendor': {'name': 'محل تجريبي'},
                },
              },
            ],
          },
        ]);
      }
      if (request.url.path.endsWith('orders/order1/slots')) {
        return json({...slots, 'orderVersion': 4});
      }
      if (request.method == 'POST') {
        posts.add(jsonDecode(request.body) as Json);
        return json({'id': 'order1', 'version': 5}, 201);
      }
      return json({}, 404);
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        builder: (context, child) =>
            Directionality(textDirection: TextDirection.rtl, child: child!),
        home: CustomerLiveOrdersScreen(api: api),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('مجدول لـ الخميس 10/12 الساعة 10:00'), findsOneWidget);
    await tester.tap(find.text('غيّر الميعاد'));
    await tester.pumpAndSettle();
    final confirm = find.text('غيّر للميعاد ده');
    expect(
      tester
          .widget<FilledButton>(
            find.ancestor(of: confirm, matching: find.byType(FilledButton)),
          )
          .onPressed,
      isNull,
    );
    await tester.tap(
      find.byKey(const ValueKey('slot:2026-12-11T08:00:00.000Z')),
    );
    await tester.pump();
    await tester.tap(confirm);
    await tester.pumpAndSettle();
    expect(posts, [
      {'scheduledFor': '2026-12-11T08:00:00.000Z', 'expectedVersion': 4},
    ]);
  });
}
