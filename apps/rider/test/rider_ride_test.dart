import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/device_position.dart' show PositionSource;
import 'package:tayarak_rider/l10n_en.dart';
import 'package:tayarak_rider/rider_map.dart' show RiderMap;
import 'package:tayarak_rider/rider_ride.dart';

import 'device_position_test.dart' show FakeSource, at;
import 'pages.dart';

// Personal ride, the Rider's side: offers and the four steps. Synthetic answers only.

http.Response json(Object? value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

const _pickup = 'قدام صيدلية الشفاء الكبيرة، شارع المحطة القديمة، جنب البوابة';

/// The button that takes the ride at the customer's price.
final take = 'اقبل بـ ${egp(3500)}';

const _destination = 'موقف الأتوبيس الجديد عند مدخل المدينة';

Map<String, Object?> offer([Map<String, Object?> change = const {}]) => {
  'id': 'offer-1',
  'rideId': 'ride-1',
  'expiresAt': DateTime.now()
      .add(const Duration(minutes: 4))
      .toUtc()
      .toIso8601String(),
  'pickupMeters': 650,
  'pickupSeconds': 120,
  'vehicleType': 'MOTORCYCLE',
  'currency': 'EGP',
  'paymentMethod': 'CASH',
  'pickup': {'text': _pickup, 'lat': 27.002, 'lng': 31.002},
  'destination': {'text': _destination, 'lat': 27.02, 'lng': 31.02},
  'routeMeters': 4200,
  'routeSeconds': 600,
  'farePiasters': 3500,
  'earningsPiasters': 2975,
  ...change,
};

Map<String, Object?> inHand([Map<String, Object?> change = const {}]) => {
  'id': 'ride-1',
  'code': 'RD42XZ',
  'stage': 'ASSIGNED',
  'version': 3,
  'vehicleType': 'MOTORCYCLE',
  'farePiasters': 3500,
  'pickup': {'text': _pickup, 'lat': 27.002, 'lng': 31.002},
  'destination': {'text': _destination, 'lat': 27.02, 'lng': 31.02},
  'routeMeters': 4200,
  'routeSeconds': 600,
  'createdAt': '2026-12-11T10:00:00.000Z',
  'commissionPiasters': 525,
  'earningsPiasters': 2975,
  'customerName': 'عميل تجريبي',
  'canRelease': true,
  'noShowFrom': null,
  'chatAvailable': false,
  ...change,
};

/// A fake service: the Rider's page, the ride steps it receives, and what it answers.
class Service {
  Map<String, Object?>? ride;
  List<Map<String, Object?>> offers = [];
  final steps = <http.Request>[];
  int ridesReads = 0;

  /// The status the next step answers with; 201 by default.
  int stepStatus = 201;
  String refusal = 'refused';

  /// The next step is recorded, and its answer never arrives.
  bool dropAnswer = false;

  /// What the page's own read and its read of the rides answer.
  int selfStatus = 200, ridesStatus = 200;

  /// The rides that have a notice.
  List<String> notices = [];

  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      final path = r.url.path;
      if (path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('auth/me')) {
        return json({
          'id': 'rider',
          'displayName': 'مندوب تجريبي',
          'role': 'RIDER',
        });
      }
      if (path.endsWith('rider/self')) {
        if (selfStatus != 200) return json({'message': 'down'}, selfStatus);
        return json({
          'activeMasterOrderCount': ride == null ? 0 : 1,
          'rider': {'status': 'ACTIVE', 'online': true},
          'offers': [],
        });
      }
      if (path.endsWith('rider/route')) {
        // The ride's own route, as the service makes it: a pickup until the trip starts, and a dropoff.
        return json({
          'geometryState': 'DISABLED',
          'route': ride == null
              ? null
              : {
                  'id': 'route',
                  'version': 1,
                  'mode': 'LIVE',
                  'activeMasterOrderCount': 1,
                  'maxOrders': 3,
                  'isFrozen': false,
                  'geometry': null,
                  'riderLocation': null,
                  'stops': [
                    if (ride!['stage'] != 'STARTED')
                      {
                        'key': 'ride-pickup:ride-1',
                        'kind': 'PICKUP',
                        'orderId': 'ride-1',
                        'lat': 27.002,
                        'lng': 31.002,
                        'title': 'نقطة الركوب',
                        'address': _pickup,
                      },
                    {
                      'key': 'ride-1',
                      'kind': 'DROPOFF',
                      'orderId': 'ride-1',
                      'lat': 27.02,
                      'lng': 31.02,
                      'title': 'العميل',
                      'address': _destination,
                    },
                  ],
                },
        });
      }
      if (path.endsWith('/live/rides/rider')) {
        ridesReads++;
        if (ridesStatus != 200) return json({'message': 'down'}, ridesStatus);
        return json({'pollAfterSeconds': 5, 'ride': ride, 'offers': offers});
      }
      if (path.endsWith('/live/rides/rider/history')) {
        return json({
          'items': [
            inHand({
              'stage': 'COMPLETED',
              'completedAt': '2026-12-11T10:30:00.000Z',
            }),
            inHand({
              'id': 'ride-0',
              'stage': 'CANCELLED',
              'earningsPiasters': 0,
              'cancelledAt': '2026-12-11T09:00:00.000Z',
            }),
          ],
        });
      }
      if (path.endsWith('/notifications')) {
        return json({
          'items': [
            for (final id in notices)
              {
                'id': 'notice-$id',
                'kind': 'RIDE_OFFERED',
                'orderId': id,
                'read': true,
                'resourceType': 'RIDER_RIDE',
                'title': 'إشعار $id',
                'createdAt': '2026-12-20T10:00:00.000Z',
              },
          ],
          'nextBefore': null,
        });
      }
      if (r.method == 'POST' && path.contains('/live/rides/')) {
        steps.add(r);
        if (stepStatus != 201) {
          return json({'message': refusal}, stepStatus);
        }
        if (path.endsWith('/accept')) {
          offers = [];
          ride = inHand();
        } else if (path.endsWith('/propose')) {
          offers = [
            {
              ...offers.single,
              'proposedPiasters':
                  (jsonDecode(r.body) as Map<String, dynamic>)['farePiasters'],
            },
          ];
        } else if (path.endsWith('/reject')) {
          offers = [];
        } else if (path.endsWith('/arrived')) {
          ride = inHand({'stage': 'ARRIVED', 'arrivedAt': 'x'});
        } else if (path.endsWith('/start')) {
          ride = inHand({'stage': 'STARTED', 'canRelease': false});
        } else if (path.endsWith('/complete') ||
            path.endsWith('/release') ||
            path.endsWith('/no-show')) {
          ride = null;
        }
        if (dropAnswer) {
          dropAnswer = false;
          throw http.ClientException('the answer was lost');
        }
        return json({'ok': true}, 201);
      }
      return json({'message': 'Not Found'}, 404);
    }),
  );

  Future<void> signIn() =>
      api.login('+10000000000', 'synthetic password', requiredRole: 'RIDER');
  String stepPath(int i) => steps[i].url.path;
  Map<String, dynamic> stepBody(int i) =>
      jsonDecode(steps[i].body) as Map<String, dynamic>;
}

Widget app(Widget home, {double scale = 1}) => MaterialApp(
  theme: tayarakTheme(),
  locale: appLocale,
  supportedLocales: supportedAppLocales,
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  builder: (context, child) => MediaQuery(
    data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
    child: child!,
  ),
  home: home,
);

Future<Service> open(
  WidgetTester t, {
  Size size = const Size(420, 2600),
}) async {
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final service = Service();
  await service.signIn();
  return service;
}

Future<void> start(
  WidgetTester t,
  Service service, {
  double scale = 1,
  bool directions = false,
  PositionSource gps = const PositionSource(),
}) async {
  await t.pumpWidget(
    app(
      ConnectedRider(
        client: service.api,
        directions: directions,
        positionSource: gps,
      ),
      scale: scale,
    ),
  );
  await t.pumpAndSettle();
  await readPage(t);
  await t.pumpAndSettle();
}

/// From the ride's map to the list of «الطلبات».
Future<void> toList(WidgetTester t) async {
  await t.tap(find.byTooltip(tr('الطلبات والعروض')));
  await t.pumpAndSettle();
}

Future<void> close(WidgetTester t, Service service) async {
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(minutes: 1));
  service.api.close();
}

void main() {
  setUpAll(() => addEnglish(riderEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets(
    'a ride offer shows the points, the road and the cash, never a share or the customer, and is accepted once',
    (t) async {
      final service = await open(t);
      service.offers = [offer()];
      await start(t, service);
      expect(find.text('مشوار شخصي'), findsOneWidget);
      expect(find.text('هتستلم من العميل كاش'), findsOneWidget);
      expect(find.text(egp(3500)), findsOneWidget, reason: 'one amount');
      for (final hidden in ['29.75', '5.25', 'نصيبك', 'عمولة']) {
        expect(find.textContaining(hidden), findsNothing);
      }
      expect(
        find.text('اقترح سعر تاني'),
        findsNothing,
        reason: 'this service takes no other price',
      );
      expect(find.textContaining('650 متر'), findsOneWidget);
      expect(find.textContaining('4.2 كم'), findsOneWidget);
      expect(find.text(_pickup), findsOneWidget);
      expect(find.text(_destination), findsOneWidget);
      expect(find.textContaining('عميل تجريبي'), findsNothing);
      expect(find.text('مستني طلب'), findsNothing);

      await t.tap(find.text(take));
      await t.pumpAndSettle();
      expect(
        service.steps.single.url.path,
        '/api/live/rides/offers/offer-1/accept',
      );
      expect(service.steps.single.headers['Idempotency-Key'], isNotEmpty);
      // The ride is now in hand, on its map and with its own steps; the shop-order trip buttons are not shown for it.
      expect(find.text('رايح لنقطة الركوب'), findsOneWidget);
      expect(find.text('روح لنقطة الركوب'), findsOneWidget);
      expect(find.text('العميل: \u2068عميل تجريبي\u2069'), findsOneWidget);
      expect(find.text('مشوار شخصي'), findsNothing);
      expect(find.text('سلّم الطلب وحصّل الفلوس'), findsNothing);
      expect(find.text('دفع تمن البضاعة للمحل'), findsNothing);
      await toList(t);
      expect(find.text('المشوار اللي معاك'), findsOneWidget);
      expect(find.text('سلّم الطلب وحصّل الفلوس'), findsNothing);
      expect(t.takeException(), isNull);
      await close(t, service);
    },
  );

  testWidgets(
    'the ride in hand opens on its map: where to go, the way there and the step, until it is over',
    (t) async {
      final service = await open(t, size: const Size(420, 900));
      service.ride = inHand();
      final gps = FakeSource()..first = at(27.0, 31.0);
      await start(t, service, directions: true, gps: gps);
      // The Rider is online and allowed the place: it is sent without a button.
      expect(find.text('ابعت موقعي'), findsNothing);
      final map = find.byType(RiderMap);
      expect(map, findsOneWidget);
      expect(find.text('رايح لنقطة الركوب'), findsOneWidget);
      expect(find.byTooltip('نقطة الركوب'), findsOneWidget);
      expect(find.byTooltip('الوجهة'), findsOneWidget);
      expect(find.byTooltip('وجّهني بتطبيق الخرايط'), findsOneWidget);
      // Only the place to go to now, and the step's button on the screen without scrolling.
      expect(find.text(_pickup), findsOneWidget);
      expect(find.text(_destination), findsNothing);
      expect(find.text('وصلت لنقطة الركوب').hitTestable(), findsOneWidget);
      // A closed sheet leaves the map its room and says what to do.
      await t.tap(find.bySemanticsLabel('كبّر الخريطة'));
      await t.pumpAndSettle();
      expect(find.text('روح لنقطة الركوب'), findsOneWidget);
      expect(find.text('وصلت لنقطة الركوب'), findsNothing);
      await t.tap(find.bySemanticsLabel('اعرض الخطوة كلها'));
      await t.pumpAndSettle();

      // The list still has the ride, with the way back to its map.
      await toList(t);
      expect(map, findsNothing);
      expect(find.text('المشوار اللي معاك'), findsOneWidget);
      expect(find.text(_destination), findsOneWidget);
      await t.scrollUntilVisible(find.text('افتح الخريطة'), 200);
      await t.ensureVisible(find.text('افتح الخريطة'));
      await t.pumpAndSettle();
      await t.tap(find.text('افتح الخريطة'));
      await t.pumpAndSettle();
      expect(map, findsOneWidget);

      await t.tap(find.text('وصلت لنقطة الركوب'));
      await t.pumpAndSettle();
      expect(find.text('عند نقطة الركوب'), findsOneWidget);
      expect(
        find.byTooltip('وجّهني بتطبيق الخرايط'),
        findsNothing,
        reason: 'the Rider is there',
      );
      service.ride = inHand({'stage': 'STARTED', 'canRelease': false});
      await readPage(t);
      await t.pumpAndSettle();
      expect(find.text('رايح للوجهة'), findsOneWidget);
      expect(find.text(_destination), findsOneWidget);
      expect(find.byTooltip('نقطة الركوب'), findsNothing);

      // Over, whoever ended it: the list, ready for the next offer.
      service.ride = null;
      await readPage(t);
      await t.pumpAndSettle();
      expect(map, findsNothing);
      expect(find.text('مستني طلب'), findsOneWidget);
      await close(t, service);
    },
  );

  testWidgets(
    'a ride offer can be refused; a taken one says so and disappears',
    (t) async {
      final service = await open(t);
      service.offers = [offer()];
      await start(t, service);
      await t.tap(find.text('رفض'));
      await t.pumpAndSettle();
      expect(service.stepPath(0), '/api/live/rides/offers/offer-1/reject');
      expect(find.text('مشوار شخصي'), findsNothing);
      expect(find.text('مستني طلب'), findsOneWidget);

      service.offers = [
        offer({'id': 'offer-2'}),
      ];
      await readPage(t);
      await t.pumpAndSettle();
      service.stepStatus = 409;
      service.offers = [];
      await t.tap(find.text(take));
      await t.pumpAndSettle();
      expect(find.byType(Notice), findsWidgets);
      expect(
        find.text(take),
        findsNothing,
        reason: 'what is open now is shown',
      );
      await close(t, service);
    },
  );

  testWidgets(
    'a notice about a ride leads to its own offer, and to the ride once it is in hand',
    (t) async {
      final service = await open(t, size: const Size(360, 800));
      const here = 'محطة القطر';
      service
        ..offers = [
          offer(),
          offer({
            'id': 'offer-2',
            'rideId': 'ride-2',
            'pickup': {'text': here, 'lat': 27.002, 'lng': 31.002},
          }),
        ]
        ..notices = ['ride-1', 'ride-2'];
      await start(t, service);
      Future<void> tapNotice(String id) async {
        await openNotices(t);
        await t.tap(find.text('إشعار $id'));
        await t.pumpAndSettle();
      }

      await tapNotice('ride-2');
      expect(find.text(here).hitTestable(), findsOneWidget);
      expect(find.text(_pickup).hitTestable(), findsNothing);
      expect(t.getRect(find.text(here)).top, greaterThanOrEqualTo(0));
      // The ride in hand: its map, also from down the list.
      service
        ..ride = inHand()
        ..offers = [];
      await t.drag(find.byType(ListView), const Offset(0, -2000));
      await t.pumpAndSettle();
      await tapNotice('ride-1');
      expect(find.text('رايح لنقطة الركوب').hitTestable(), findsOneWidget);
      expect(find.text('روح لنقطة الركوب').hitTestable(), findsOneWidget);
      await close(t, service);
    },
  );

  testWidgets(
    'an automatic offer waits for an answer instead of counting down',
    (t) async {
      final service = await open(t);
      service.offers = [
        offer({
          'expiresAt': DateTime.now()
              .add(const Duration(days: 3650))
              .toUtc()
              .toIso8601String(),
        }),
      ];
      await start(t, service);
      expect(find.text('مستني ردك'), findsOneWidget);
      expect(find.textContaining('ثانية'), findsNothing);
      expect(
        t
            .widget<FilledButton>(find.widgetWithText(FilledButton, take))
            .onPressed,
        isNotNull,
      );
      await close(t, service);
    },
  );

  testWidgets('an expired offer cannot be pressed', (t) async {
    final service = await open(t);
    service.offers = [
      offer({
        'expiresAt': DateTime.now()
            .subtract(const Duration(seconds: 5))
            .toUtc()
            .toIso8601String(),
      }),
    ];
    await start(t, service);
    expect(find.text('العرض انتهى • حدّث القائمة'), findsOneWidget);
    expect(
      t.widget<FilledButton>(find.widgetWithText(FilledButton, take)).onPressed,
      isNull,
    );
    expect(
      t.widget<TextButton>(find.widgetWithText(TextButton, 'رفض')).onPressed,
      isNull,
    );
    await close(t, service);
  });

  testWidgets('the four steps: arrived, start, end with the exact fare', (
    t,
  ) async {
    final service = await open(t);
    service.ride = inHand();
    await start(t, service);
    await t.tap(find.text('وصلت لنقطة الركوب'));
    await t.pumpAndSettle();
    expect(service.stepPath(0), '/api/live/rides/ride-1/arrived');
    expect(find.text('استنى العميل يركب'), findsOneWidget);
    // A finger still tapping where «وصلت» was does not start the trip.
    await t.tap(find.text('ابدأ المشوار'), warnIfMissed: false);
    await t.pump();
    expect(service.steps, hasLength(1));
    await t.pump(const Duration(seconds: 2));
    await t.tap(find.text('ابدأ المشوار'));
    await t.pumpAndSettle();
    expect(service.stepPath(1), '/api/live/rides/ride-1/start');
    expect(service.stepBody(1), isEmpty, reason: 'nobody types a code');
    expect(find.text('وصّل العميل للوجهة'), findsOneWidget);
    expect(
      find.text('مش هقدر أكمّل المشوار ده'),
      findsNothing,
      reason: 'not once the trip started',
    );

    await t.tap(find.textContaining('وصلنا • استلمت'));
    await t.pumpAndSettle();
    expect(find.text('استلمت الأجرة؟'), findsOneWidget);
    expect(find.textContaining('عمولة'), findsNothing);
    expect(find.textContaining('5.25'), findsNothing);
    await t.tap(find.text('رجوع'));
    await t.pumpAndSettle();
    expect(service.steps.length, 2, reason: 'nothing is sent without a yes');
    await t.tap(find.textContaining('وصلنا • استلمت'));
    await t.pumpAndSettle();
    await t.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(FilledButton),
      ),
    );
    await t.pumpAndSettle();
    expect(service.stepPath(2), '/api/live/rides/ride-1/complete');
    expect(service.stepBody(2), {'farePiasters': 3500});
    expect(find.text('وصّل العميل للوجهة'), findsNothing);
    expect(find.text('مستني طلب'), findsOneWidget);
    expect(
      service.steps.map((s) => s.headers['Idempotency-Key']).toSet().length,
      3,
      reason: 'each step has its own key',
    );
    await close(t, service);
  });

  testWidgets(
    'a step or an accept whose answer was lost is sent again as the same request',
    (t) async {
      final service = await open(t);
      service.ride = inHand();
      await start(t, service);
      service.dropAnswer = true;
      await t.tap(find.text('وصلت لنقطة الركوب'));
      await t.pumpAndSettle();
      expect(find.textContaining('مفيش اتصال بالخدمة'), findsOneWidget);
      await t.tap(find.text('وصلت لنقطة الركوب'));
      await t.pumpAndSettle();
      expect(service.steps, hasLength(2));
      expect(
        service.steps.map((s) => s.headers['Idempotency-Key']).toSet(),
        hasLength(1),
      );

      service
        ..ride = null
        ..offers = [offer()];
      await readPage(t);
      await t.pumpAndSettle();
      service.dropAnswer = true;
      await t.tap(find.text(take));
      await t.pumpAndSettle();
      // The ride is his already, and an older service calls a second accept "taken".
      service
        ..stepStatus = 409
        ..refusal = 'Another Rider already took this order';
      await t.tap(find.text(take));
      await t.pumpAndSettle();
      expect(
        service.steps[2].headers['Idempotency-Key'],
        service.steps[3].headers['Idempotency-Key'],
      );
      expect(find.text('روح لنقطة الركوب'), findsOneWidget);
      expect(find.textContaining('مندوب تاني'), findsNothing);
      await close(t, service);
    },
  );

  testWidgets('a failed read of the rides keeps the ride in hand', (t) async {
    final service = await open(t);
    service.ride = inHand();
    await start(t, service);
    expect(find.text('روح لنقطة الركوب'), findsOneWidget);
    for (final (status, kept) in [(502, true), (503, true), (404, false)]) {
      service.ridesStatus = status;
      await readPage(t);
      await t.pumpAndSettle();
      expect(
        find.text('روح لنقطة الركوب'),
        kept ? findsOneWidget : findsNothing,
        reason: '$status',
      );
      if (kept) expect(find.textContaining('المحل'), findsNothing);
    }
    await close(t, service);
  });

  testWidgets('refusing a ride offer that is gone takes its card away', (
    t,
  ) async {
    final service = await open(t);
    service.offers = [offer()];
    await start(t, service);
    service
      ..stepStatus = 409
      ..offers = [];
    await t.tap(find.text('رفض'));
    await t.pumpAndSettle();
    expect(find.text(take), findsNothing);
    await close(t, service);
  });

  testWidgets(
    'the Rider asks for another price, sees that it waits, and may change it or take the customer\'s',
    (t) async {
      final service = await open(t);
      service.offers = [
        offer({
          'maxFarePiasters': 5250,
          'proposedPiasters': null,
          'expiresAt': DateTime.now()
              .add(const Duration(days: 30))
              .toUtc()
              .toIso8601String(),
        }),
      ];
      await start(t, service);
      await t.tap(find.text('اقترح سعر تاني'));
      await t.pumpAndSettle();
      // It opens a tenth above the customer's price, in whole pounds, and stays inside the limits.
      expect(find.text('ابعت السعر • ${egp(3900)}'), findsOneWidget);
      expect(find.text('أقل سعر ${egp(3600)}'), findsOneWidget);
      expect(find.text('أعلى سعر ${egp(5200)}'), findsOneWidget);
      await t.tap(find.byTooltip('زوّد السعر'));
      await t.pump();
      await t.tap(find.text('ابعت السعر • ${egp(4000)}'));
      await t.pumpAndSettle();
      expect(service.stepPath(0), '/api/live/rides/offers/offer-1/propose');
      expect(service.stepBody(0), {'farePiasters': 4000});
      expect(
        find.text('عرضت ${egp(4000)} • مستنيين رد العميل'),
        findsOneWidget,
      );
      expect(find.text(take), findsOneWidget, reason: 'still open to take');
      expect(find.text('مستني العميل'), findsOneWidget);
      expect(find.text('مستني ردك'), findsNothing);
      // The same price again is nothing to send; another one is.
      await t.tap(find.text('غيّر السعر اللي عرضته'));
      await t.pumpAndSettle();
      await t.tap(find.text('ابعت السعر • ${egp(4000)}'));
      await t.pumpAndSettle();
      expect(service.steps, hasLength(1));
      // The customer went up to it: nothing waits any more, the ride is there to take.
      service.offers = [
        offer({
          'farePiasters': 4000,
          'maxFarePiasters': 5250,
          'proposedPiasters': 4000,
        }),
      ];
      await readPage(t);
      await t.pumpAndSettle();
      expect(find.textContaining('مستنيين رد العميل'), findsNothing);
      expect(find.text('اقبل بـ ${egp(4000)}'), findsOneWidget);
      // At the highest price there is nothing more to ask for.
      service.offers = [
        offer({'farePiasters': 5250, 'maxFarePiasters': 5250}),
      ];
      await readPage(t);
      await t.pumpAndSettle();
      expect(find.text('اقترح سعر تاني'), findsNothing);
      // The customer took the price: the ride opens by itself.
      service
        ..offers = []
        ..ride = inHand({'farePiasters': 4000});
      await readPage(t);
      await t.pumpAndSettle();
      expect(find.text('روح لنقطة الركوب'), findsOneWidget);
      expect(t.takeException(), isNull);
      await close(t, service);
    },
  );

  testWidgets('a refused price says why and keeps the offer', (t) async {
    final service = await open(t);
    service.offers = [
      offer({'maxFarePiasters': 5250, 'proposedPiasters': null}),
    ];
    await start(t, service);
    service
      ..stepStatus = 409
      ..refusal = 'The customer already pays this much; take the ride';
    await t.tap(find.text('اقترح سعر تاني'));
    await t.pumpAndSettle();
    await t.tap(find.text('ابعت السعر • ${egp(3900)}'));
    await t.pumpAndSettle();
    expect(find.textContaining('العميل بقى يدفع المبلغ ده'), findsOneWidget);
    expect(find.text(take), findsOneWidget);
    await close(t, service);
  });

  testWidgets('giving a ride back needs a reason', (t) async {
    final service = await open(t);
    service.ride = inHand();
    await start(t, service);
    await t.tap(find.text('مش هقدر أكمّل المشوار ده'));
    await t.pumpAndSettle();
    FilledButton give() => t.widget(find.widgetWithText(FilledButton, 'اعتذر'));
    expect(give().onPressed, isNull);
    await t.enterText(find.byType(TextField), '   ');
    await t.pump();
    expect(give().onPressed, isNull);
    await t.enterText(find.byType(TextField), 'عطل في الموتوسيكل');
    await t.pump();
    await t.tap(find.widgetWithText(FilledButton, 'اعتذر'));
    await t.pumpAndSettle();
    expect(service.stepPath(0), '/api/live/rides/ride-1/release');
    expect(service.stepBody(0), {'reason': 'عطل في الموتوسيكل'});
    expect(find.text('روح لنقطة الركوب'), findsNothing);
    expect(find.text('مستني طلب'), findsOneWidget);
    await close(t, service);
  });

  testWidgets(
    '"the customer did not come" exists only with a waiting time, and only after it',
    (t) async {
      final service = await open(t);
      service.ride = inHand({'stage': 'ARRIVED'});
      await start(t, service);
      expect(
        find.textContaining('العميل مجاش'),
        findsNothing,
        reason: 'no waiting time set',
      );

      service.ride = inHand({
        'stage': 'ARRIVED',
        'noShowFrom': DateTime.now()
            .add(const Duration(minutes: 3))
            .toUtc()
            .toIso8601String(),
      });
      await readPage(t);
      await t.pumpAndSettle();
      final waiting = find.textContaining('لو العميل مجاش تقدر تقفل الساعة');
      expect(waiting, findsOneWidget);
      expect(
        t
            .widget<OutlinedButton>(
              find.ancestor(of: waiting, matching: find.byType(OutlinedButton)),
            )
            .onPressed,
        isNull,
      );

      service.ride = inHand({
        'stage': 'ARRIVED',
        'noShowFrom': DateTime.now()
            .subtract(const Duration(seconds: 1))
            .toUtc()
            .toIso8601String(),
      });
      await readPage(t);
      await t.pumpAndSettle();
      await t.tap(find.text('العميل مجاش'));
      await t.pumpAndSettle();
      await t.tap(find.text('هستنى شوية'));
      await t.pumpAndSettle();
      expect(service.steps, isEmpty);
      await t.tap(find.text('العميل مجاش'));
      await t.pumpAndSettle();
      await t.tap(find.text('اقفل المشوار'));
      await t.pumpAndSettle();
      expect(service.stepPath(0), '/api/live/rides/ride-1/no-show');
      await close(t, service);
    },
  );

  testWidgets('a failing rides answer never hides the rest of the page', (
    t,
  ) async {
    t.view.physicalSize = const Size(420, 2600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((r) async {
        final path = r.url.path;
        if (path.endsWith('login')) {
          return json({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (path.endsWith('auth/me')) {
          return json({'id': 'rider', 'displayName': 'مندوب', 'role': 'RIDER'});
        }
        if (path.endsWith('rider/self')) {
          return json({
            'activeMasterOrderCount': 0,
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': [],
          });
        }
        if (path.endsWith('/live/rides/rider')) {
          return json({'message': 'x'}, 503);
        }
        if (path.endsWith('rider/route')) {
          return json({'route': null, 'geometryState': 'NO_ROUTE'});
        }
        return json({'message': 'Not Found'}, 404);
      }),
    );
    await api.login(
      '+10000000000',
      'synthetic password',
      requiredRole: 'RIDER',
    );
    await t.pumpWidget(app(ConnectedRider(client: api)));
    await t.pumpAndSettle();
    await readPage(t);
    await t.pumpAndSettle();
    expect(find.text('مستني طلب'), findsOneWidget);
    // Only the usual position reminder may show: no error for the rides that did not answer.
    expect(
      t
          .widgetList<Notice>(find.byType(Notice))
          .where((n) => n.tone == Tone.danger),
      isEmpty,
    );
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('my rides: the cash of each, never a share or a commission', (
    t,
  ) async {
    final service = await open(t);
    await t.pumpWidget(app(RiderRideHistory(api: service.api)));
    await t.pumpAndSettle();
    expect(find.text('آخر 2 مشوار'), findsOneWidget);
    expect(
      find.textContaining('35.00'),
      findsNWidgets(2),
      reason: 'the total and the finished ride',
    );
    for (final hidden in ['29.75', '5.25', 'نصيبك', 'عمولة']) {
      expect(find.textContaining(hidden), findsNothing);
    }
    expect(find.text('خلص'), findsOneWidget);
    expect(find.text('اتلغى'), findsOneWidget);
    expect(find.text('من غير فلوس'), findsOneWidget);
    await close(t, service);
  });

  for (final scale in [2.0, 1.0]) {
    testWidgets(
      'an offer and the ride in hand at text size $scale fit and can be used',
      (t) async {
        final handle = t.ensureSemantics();
        final service = await open(t, size: const Size(360, 780));
        service.offers = [
          offer({'maxFarePiasters': 5250, 'proposedPiasters': 4000}),
        ];
        service.ride = inHand({
          'stage': 'ARRIVED',
          'chatAvailable': true,
          'noShowFrom': DateTime.now()
              .add(const Duration(minutes: 3))
              .toUtc()
              .toIso8601String(),
        });
        await start(t, service, scale: scale);
        // First the ride's map with its sheet, then the list.
        for (var i = 0; i < 4; i++) {
          await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
          await expectLater(t, meetsGuideline(androidTapTargetGuideline));
          await t.drag(
            find.byType(SingleChildScrollView).last,
            const Offset(0, -200),
            warnIfMissed: false,
          );
          await t.pumpAndSettle();
        }
        expect(t.takeException(), isNull);
        await toList(t);
        final page = find.byType(Scrollable).first;
        for (var i = 0; i < 14; i++) {
          await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
          await expectLater(t, meetsGuideline(androidTapTargetGuideline));
          await t.drag(page, const Offset(0, -500), warnIfMissed: false);
          await t.pumpAndSettle();
        }
        expect(t.takeException(), isNull);
        await close(t, service);
        handle.dispose();
      },
    );
  }

  testWidgets('the ride screens read in English, left to right', (t) async {
    appLanguage.value = AppLanguage.en;
    final service = await open(t);
    service.offers = [
      offer({'maxFarePiasters': 5250, 'proposedPiasters': 4000}),
    ];
    service.ride = inHand({'stage': 'STARTED'});
    await start(t, service);
    expect(
      Directionality.of(t.element(find.byType(Scaffold).first)),
      TextDirection.ltr,
    );
    expect(find.text('Going to the destination'), findsOneWidget);
    await toList(t);
    expect(find.text('Your ride'), findsOneWidget);
    expect(find.text('Take the customer to the destination'), findsOneWidget);
    expect(find.text('Personal ride'), findsNWidgets(2), reason: 'both cards');
    expect(find.text('Available offers'), findsOneWidget);
    expect(find.textContaining('Accept for'), findsOneWidget);
    final fromServer = {_pickup, _destination};
    final arabic = RegExp(r'[؀-ۿ]');
    final left = [
      for (final e in find.byType(Text).evaluate())
        if (arabic.hasMatch((e.widget as Text).data ?? '') &&
            !fromServer.contains((e.widget as Text).data) &&
            !((e.widget as Text).data ?? '').contains('عميل تجريبي') &&
            !((e.widget as Text).data ?? '').contains('مندوب') &&
            !((e.widget as Text).data ?? '').contains('عربي'))
          (e.widget as Text).data,
    ];
    expect(left, isEmpty);
    await t.pumpWidget(app(RiderRideHistory(api: service.api)));
    await t.pumpAndSettle();
    expect(find.text('My rides'), findsOneWidget);
    await close(t, service);
  });
}
