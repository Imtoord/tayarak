import 'dart:async';

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/device_position.dart' show PositionSource;
import 'package:tayarak_rider/rider_home.dart' show DeliveredScreen;
import 'package:material_ui/material_ui.dart';

import 'connected_test.dart' show app, response;
import 'device_position_test.dart' show FakeSource, at;
import 'qa_1_0_0_test.dart' show backgroundAndBack;
import 'pages.dart';

Json trip() => {
  'geometryState': 'DISABLED',
  'route': {
    'id': 'route',
    'version': 1,
    'mode': 'SANDBOX',
    'activeMasterOrderCount': 1,
    'maxOrders': 3,
    'isFrozen': false,
    'geometry': null,
    'riderLocation': null,
    'stops': [
      {
        'key': 'order-a',
        'kind': 'DROPOFF',
        'orderId': 'order-a',
        'lat': 27.0,
        'lng': 31.0,
      },
    ],
  },
};

/// A Rider with a real order in hand and one more offer, as the service answers them; [accept], [reject] and [routeStatus]
/// say how it takes the next step.
class RiderService {
  bool paid = false, delivered = false, taken = false, offerOpen = true;
  bool parcel = false, returning = false, dropAnswer = false;
  bool inHand = true;

  /// Where the customer of the offered order lives.
  double secondLat = 27.58, secondLng = 30.83;

  /// Shops whose own offers wait before that one.
  List<String> earlier = const [];

  /// The first order's status when it is not the one its payment gives.
  String? orderStatus;

  /// The Rider's statement, for «فلوسي».
  bool figures = false;

  /// The page's next read waits for this, then fails.
  Completer<void>? failing;

  /// The route has no stop for the unpaid shop, as after staff undid its payment.
  bool shopStopGone = false;

  /// How many products the shop's part has.
  int products = 0;

  /// «اطلب أي حاجة» is open in the region.
  bool anything = false;
  int boardReads = 0;
  int accept = 201, reject = 201, selfStatus = 200;
  int routeStatus = 200, figuresReads = 0, routeReads = 0;

  /// The phone has no network: no request leaves it.
  bool noNetwork = false;

  /// The road line as the service answers it: its state, and its points (longitude, latitude).
  String roadState = 'DISABLED';
  List<List<double>>? road;
  int meters = 3600;

  /// Runs when the service takes a position.
  void Function()? onPosition;
  String acceptMessage = '';
  final keys = <String, List<String>>{};

  late final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      final path = r.url.path.replaceFirst('/api/', '');
      if (noNetwork) throw http.ClientException('no network');
      http.Response refuse(int status, [String message = '']) =>
          http.Response('{"message":"$message"}', status);
      if (r.method == 'POST') {
        (keys[path.split('/').last] ??= []).add(
          r.headers['Idempotency-Key'] ?? '',
        );
      }
      switch (path) {
        case 'auth/login':
          return response({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        case 'auth/me':
          return response({'id': 'r1', 'displayName': 'طيار', 'role': 'RIDER'});
        case 'dispatch/offers/offer-2/accept':
          if (accept != 201) return refuse(accept, acceptMessage);
          taken = true;
          if (dropAnswer) {
            dropAnswer = false;
            throw http.ClientException('the answer was lost');
          }
          return response({'routeId': 'route-1'});
        case 'dispatch/offers/offer-2/reject':
          if (reject != 201) return refuse(reject);
          offerOpen = false;
          return response({'rejected': true});
        case 'live/rider/vendor-orders/vo-1/payment':
          paid = true;
          return response({});
        case 'live/rider/orders/order-1/delivery':
          delivered = true;
          return response({});
        case 'rider/self':
          if (failing case final held?) {
            failing = null;
            await held.future;
            return refuse(500);
          }
          if (selfStatus != 200) return refuse(selfStatus);
          return response({
            'activeMasterOrderCount':
                (inHand && !delivered ? 1 : 0) + (taken ? 1 : 0),
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': [
              for (final shop in earlier)
                {
                  'id': 'offer-$shop',
                  'job': {'orderId': 'order-$shop'},
                  'shops': [shop],
                  'shopCount': 1,
                  'expiresAt': DateTime.now()
                      .add(const Duration(days: 3650))
                      .toIso8601String(),
                },
              if (offerOpen && !taken)
                {
                  'id': 'offer-2',
                  'job': {'orderId': 'order-2'},
                  'expiresAt': DateTime.now()
                      .add(const Duration(days: 3650))
                      .toIso8601String(),
                },
            ],
          });
        case 'rider/location':
          onPosition?.call();
          return response({'accepted': true});
        case 'rider/route':
          routeReads++;
          if (routeStatus != 200) return refuse(routeStatus);
          final stops = [
            if (inHand && !delivered) ...[
              if (!paid && !returning && !shopStopGone)
                {
                  'key': parcel ? 'order-1:pickup' : 'vo-1',
                  'orderId': 'order-1',
                  'kind': 'PICKUP',
                  'title': parcel ? 'استلام الطرد' : 'كشري تجريبي',
                  'address': 'شارع المحطة',
                  'lat': 27.556,
                  'lng': 30.8085,
                  if (parcel) 'parcel': true,
                },
              {
                'key': 'order-1',
                'orderId': 'order-1',
                'kind': 'DROPOFF',
                'title': returning
                    ? 'رجوع الطرد للراسل'
                    : parcel
                    ? 'تسليم الطرد • منى'
                    : 'العميل',
                'address': 'شارع البحر',
                'lat': 27.57,
                'lng': 30.82,
                if (parcel) 'parcel': true,
              },
            ],
            if (taken)
              {
                'key': 'order-2',
                'orderId': 'order-2',
                'kind': 'DROPOFF',
                'title': 'العميل',
                'address': 'شارع النيل',
                'lat': secondLat,
                'lng': secondLng,
              },
          ];
          if (stops.isEmpty) {
            return response({'route': null, 'geometryState': 'NO_ROUTE'});
          }
          return response({
            'geometryState': roadState,
            'route': {
              'id': 'route-1',
              'version': 1,
              'isFrozen': false,
              'mode': 'LIVE',
              'activeMasterOrderCount': 1,
              'maxOrders': 3,
              'riderLocation': null,
              'geometry': road == null
                  ? null
                  : {
                      'coordinates': road,
                      'meters': meters,
                      'seconds': 540,
                      'isMock': false,
                    },
              'stops': stops,
            },
          });
        case 'live/rider/orders':
          return response([
            {
              'id': 'order-1',
              'status':
                  orderStatus ?? (paid ? 'OUT_FOR_DELIVERY' : 'CONFIRMED'),
              'destinationText': 'بيت العميل',
              'deliveryFeePiasters': 1900,
              'toCollectPiasters': 11900,
              'chatAvailable': false,
              'vendorOrders': [
                {
                  'id': 'vo-1',
                  'status': paid ? 'PICKED_UP' : 'READY',
                  'version': 1,
                  'itemTotalPiasters': 10000,
                  'items': [
                    for (var i = 0; i < products; i++)
                      {
                        'id': 'line-$i',
                        'productNameSnapshot': 'كشري',
                        'qty': 1,
                        'removedQty': 0,
                        'unitPricePiasters': 2500,
                        'totalPiasters': 2500,
                      },
                  ],
                  'branch': {
                    'label': 'ديروط',
                    'addressText': 'شارع المحطة',
                    'vendor': {'name': 'كشري تجريبي'},
                  },
                },
              ],
              'cashLedgerEntries': [],
            },
          ]);
        case 'live/rider/statement':
          figuresReads++;
          if (!figures) return refuse(404);
          return response({
            'period': 'WEEK',
            'periodStart': '2026-12-12T22:00:00Z',
            'periodEnd': '2026-12-19T22:00:00Z',
            'position': <String, Object?>{},
            'rows': [],
            'commissionDue': {'overdue': false, 'dueDays': 7},
          });
        case 'notifications':
          return response({
            'items': [
              for (final (id, order, title) in [
                ('n1', 'order-2', 'عرض توصيل جديد'),
                ('n2', 'order-1', 'المحل جهّز الطلب'),
              ])
                {
                  'id': id,
                  'kind': 'OFFER_OPENED',
                  'orderId': order,
                  'channel': 'offers',
                  'read': true,
                  'resourceType': 'RIDER_WORK',
                  'isSandbox': false,
                  'title': title,
                  'createdAt': '2026-12-20T10:00:00.000Z',
                },
            ],
            'nextBefore': null,
            'unreadCount': 0,
          });
        case 'parcels/rider':
          return response([]);
        case 'anything/rider/board' when anything:
          boardReads++;
          return response({'reason': null, 'mine': [], 'open': []});
      }
      return refuse(404);
    }),
  );

  /// Signs in and shows the page after its first read, on «الطلبات» unless [map].
  Future<void> show(
    WidgetTester tester, {
    bool map = false,
    PositionSource gps = const PositionSource(),
    bool directions = false,
    DateTime Function() clock = DateTime.now,
  }) async {
    await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
    await tester.pumpWidget(
      app(
        ConnectedRider(
          client: api,
          positionSource: gps,
          directions: directions,
          clock: clock,
        ),
      ),
    );
    await refresh(tester);
    if (map && find.byType(FlutterMap).evaluate().isEmpty) {
      await press(tester, find.text('افتح الخريطة'));
    }
  }

  Future<void> refresh(WidgetTester tester) async {
    await readPage(tester);
    await tester.pumpAndSettle();
  }

  Future<void> close(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    api.close();
  }
}

/// A tall phone, so the whole page is on screen.
void tallPhone(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 3200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Future<void> press(WidgetTester tester, Finder what) async {
  await tester.ensureVisible(what);
  await tester.pumpAndSettle();
  await tester.tap(what);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'opened offline: the Rider is still signed in, and the work opens when the signal is back',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 3600);
      addTearDown(tester.view.reset);
      var offline = true, refused = false, reads = 0;
      TayarakApi client(SessionStore store) => TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        store: store,
        transport: MockClient((request) async {
          if (offline) throw http.ClientException('offline');
          final path = request.url.path;
          if (path.endsWith('auth/refresh')) {
            return refused
                ? http.Response('{}', 401)
                : response({
                    'accessToken': 'A' * 43,
                    'refreshToken': 'N' * 43,
                    'expiresAt': DateTime.now()
                        .add(const Duration(minutes: 15))
                        .toIso8601String(),
                  });
          }
          if (path.endsWith('auth/me')) {
            return response({
              'id': 'rider',
              'displayName': 'مندوب',
              'role': 'RIDER',
            });
          }
          if (path.endsWith('rider/self')) {
            reads++;
            return response({
              'activeMasterOrderCount': 1,
              'rider': {'status': 'ACTIVE', 'online': false},
              'offers': [],
            });
          }
          if (path.endsWith('rider/route')) return response(trip());
          return http.Response('{}', 404);
        }),
      );
      final store = MemorySessionStore()..value = 'R' * 43;
      final api = client(store);
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال بالخدمة'), findsOneWidget);
      expect(find.text('تسجيل الدخول'), findsNothing);
      expect(store.value, 'R' * 43);

      offline = false;
      for (final state in [
        AppLifecycleState.inactive,
        AppLifecycleState.resumed,
      ]) {
        tester.binding.handleAppLifecycleStateChanged(state);
      }
      await tester.pumpAndSettle();
      expect(find.text('مفيش اتصال بالخدمة'), findsNothing);
      expect(find.text('سلّم للعميل'), findsOneWidget);
      expect(reads, greaterThan(0));
      expect(store.value, 'N' * 43);
      await tester.pumpWidget(const SizedBox());
      api.close();

      // A session the service ended is another matter: sign in again.
      refused = true;
      final ended = client(MemorySessionStore()..value = 'R' * 43);
      await tester.pumpWidget(app(ConnectedRider(client: ended)));
      await tester.pumpAndSettle();
      expect(find.text('تسجيل الدخول'), findsOneWidget);
      expect(find.text('مفيش اتصال بالخدمة'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      ended.close();
    },
  );

  testWidgets('an expired offer or a failed map never hides the current trip', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 4000);
    addTearDown(tester.view.reset);
    var routeStatus = 200, open = true;
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path;
        if (path.endsWith('login')) {
          return response({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (path.endsWith('me')) {
          return response({
            'id': 'rider',
            'displayName': 'مندوب',
            'role': 'RIDER',
          });
        }
        if (path.endsWith('accept')) {
          open = false;
          return http.Response('{}', 409);
        }
        if (path.endsWith('rider/self')) {
          return response({
            'activeMasterOrderCount': 1,
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': [
              if (open)
                {
                  'id': 'offer',
                  'job': {'orderId': 'order-b'},
                  'expiresAt': DateTime.now()
                      .add(const Duration(minutes: 4))
                      .toIso8601String(),
                },
            ],
          });
        }
        if (path.endsWith('rider/route')) {
          return routeStatus == 200
              ? response(trip())
              : http.Response('{}', routeStatus);
        }
        return http.Response('{}', 404);
      }),
    );
    await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
    await tester.pumpWidget(app(ConnectedRider(client: api)));
    await readPage(tester);
    await tester.pumpAndSettle();
    expect(find.text('سلّم للعميل'), findsOneWidget);

    routeStatus = 429;
    await readPage(tester);
    await tester.pumpAndSettle();
    expect(find.text('سلّم للعميل'), findsOneWidget);
    expect(find.textContaining('المسار ماتحدثش'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, 'اقبل الطلب'))
          .onPressed,
      isNotNull,
    );

    routeStatus = 200;
    await tester.tap(find.text('اقبل الطلب'));
    await tester.pumpAndSettle();
    expect(find.textContaining('البيانات اتغيّرت'), findsOneWidget);
    expect(find.text('اقبل الطلب'), findsNothing);
    expect(find.text('سلّم للعميل'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('going online needs consent and sends only the demo position', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 3600);
    addTearDown(tester.view.reset);
    for (final simulated in [true, false]) {
      var online = false;
      final sent = <String>[];
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          final path = request.url.path.replaceFirst('/api/', '');
          if (path == 'auth/login') {
            return response({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (path == 'auth/me') {
            return response({
              'id': 'rider',
              'displayName': 'كريم',
              'role': 'RIDER',
            });
          }
          if (request.method == 'POST') {
            sent.add('$path ${request.body}');
            if (path == 'rider/availability') {
              online = request.body.contains('"online":true');
            }
            return response({});
          }
          if (path == 'rider/self') {
            return response({
              'activeMasterOrderCount': 0,
              'rider': {'status': 'ACTIVE', 'online': online},
              'offers': [
                if (online)
                  {
                    'id': 'offer',
                    'job': {'orderId': 'order'},
                    'expiresAt': DateTime.now()
                        .add(const Duration(minutes: 4))
                        .toIso8601String(),
                    'shops': ['مخبز البركة', 'خضار الحاج علي'],
                    'shopCount': 2,
                    'routeMeters': 2450,
                    'earningsPiasters': 2400,
                    'cashNeededPiasters': 15050,
                  },
              ],
            });
          }
          if (path == 'rider/route') {
            return response({'route': null, 'geometryState': 'NO_ROUTE'});
          }
          return http.Response('{}', 404);
        }),
      );
      if (!simulated) {
        // The phone's location service is off, and the permission not given yet.
        for (final name in [
          'flutter.baseflow.com/geolocator',
          'flutter.baseflow.com/geolocator_android',
        ]) {
          tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            MethodChannel(name),
            (call) async => switch (call.method) {
              'checkPermission' => LocationPermission.denied.index,
              'requestPermission' => LocationPermission.whileInUse.index,
              'getLocationAccuracy' => LocationAccuracyStatus.precise.index,
              'isLocationServiceEnabled' => false,
              // The Rider leaves it off when the phone asks.
              _ => throw PlatformException(code: 'LOCATION_SERVICES_DISABLED'),
            },
          );
        }
      }
      await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
      await tester.pumpWidget(
        app(
          ConnectedRider(
            key: ValueKey(simulated),
            client: api,
            simulatePosition: simulated,
          ),
        ),
      );
      await readPage(tester);
      await tester.pumpAndSettle();
      expect(sent, isEmpty);
      await switchWork(tester);
      if (!simulated) {
        // A real build explains location sharing first; nothing is sent until the Rider agrees.
        expect(find.text('نشارك موقعك وانت بتستقبل عروض؟'), findsOneWidget);
        expect(sent, isEmpty);
        await tester.tap(find.text('موافق، اتصل'));
        await tester.pumpAndSettle();
        // No GPS in a widget test: the app turns receiving straight off rather than stay online without a position.
        expect(sent, [
          'rider/availability {"online":true,"locationConsent":true}',
          'rider/availability {"online":false,"locationConsent":false}',
        ]);
        await openTab(tester, 'الطلبات');
        expect(find.textContaining('GPS'), findsOneWidget);
      } else {
        // The demo has a place of its own and takes none from the phone, so there is nothing to agree to.
        expect(find.byType(AlertDialog), findsNothing);
        expect(sent, [
          'rider/availability {"online":true,"locationConsent":true}',
          'rider/location {"latitude":27.0,"longitude":31.0}',
        ]);
        await openTab(tester, 'الطلبات');
        expect(find.text('طلب من محلين'), findsOneWidget);
        expect(find.textContaining('24.00'), findsOneWidget);
        expect(find.textContaining('150.50'), findsOneWidget);
        expect(find.text('2.5 كم'), findsOneWidget);
        expect(find.text('مخبز البركة'), findsOneWidget);
        expect(find.text('خضار الحاج علي'), findsOneWidget);
        await switchWork(tester);
        await tester.tap(find.text('قفل الاستقبال'));
        await tester.pumpAndSettle();
        expect(
          sent.last,
          'rider/availability {"online":false,"locationConsent":false}',
        );
        expect(find.text('مش متصل'), findsOneWidget);
      }
      await tester.pumpWidget(const SizedBox());
      api.close();
    }
  });

  testWidgets(
    'accept stays tappable during the 15-second refresh and runs right after it',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 4000);
      addTearDown(tester.view.reset);
      var accepted = false;
      Completer<void>? gate;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          final path = request.url.path;
          if (path.endsWith('login')) {
            return response({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (path.endsWith('me')) {
            return response({
              'id': 'rider',
              'displayName': 'مندوب',
              'role': 'RIDER',
            });
          }
          if (path.endsWith('accept')) {
            accepted = true;
            return response({'routeId': 'route'});
          }
          if (path.endsWith('rider/self')) {
            await gate?.future;
            return response({
              'activeMasterOrderCount': 0,
              'rider': {'status': 'ACTIVE', 'online': true},
              'offers': [
                if (!accepted)
                  {
                    'id': 'offer',
                    'job': {'orderId': 'order-b'},
                    'expiresAt': DateTime.now()
                        .add(const Duration(minutes: 4))
                        .toIso8601String(),
                  },
              ],
            });
          }
          if (path.endsWith('rider/route')) {
            return response({'geometryState': 'NO_ROUTE', 'route': null});
          }
          return http.Response('{}', 404);
        }),
      );
      await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await readPage(tester);
      await tester.pumpAndSettle();
      expect(find.text('اقبل الطلب'), findsOneWidget);

      // The background refresh starts and is still waiting for the server.
      // The app times its refresh by the wall clock: let real time pass, then let its 1-second tick run.
      gate = Completer<void>();
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(seconds: 16)),
      );
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      final accept = find.widgetWithText(FilledButton, 'اقبل الطلب');
      expect(tester.widget<FilledButton>(accept).onPressed, isNotNull);
      await tester.tap(accept);
      await tester.pump();
      expect(accepted, isFalse);
      gate.complete();
      gate = null;
      await tester.pumpAndSettle();
      expect(accepted, isTrue);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'a refresh that fails while a tap waits for it leaves no error on the step that went through',
    (tester) async {
      tallPhone(tester);
      var now = DateTime.utc(2026, 12, 23, 10);
      final s = RiderService()..inHand = false;
      await s.show(
        tester,
        gps: FakeSource()..first = at(27.55, 30.8),
        clock: () => now,
      );
      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      final refresh = s.failing = Completer<void>();
      now = now.add(const Duration(seconds: 16));
      await tester.pump(const Duration(seconds: 1));
      expect(s.failing, isNull, reason: 'the refresh is on its way');
      await tester.tap(find.text('اقبل الطلب'));
      await tester.pump();
      expect(s.keys['accept'], isNull);
      refresh.complete();
      await tester.pumpAndSettle();
      expect(s.keys['accept'], hasLength(1));
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(find.byType(Notice), findsNothing);
      await s.close(tester);
    },
  );

  testWidgets(
    'a payment that was recorded leads to the customer, also when the page cannot be read after it',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()..offerOpen = false;
      await s.show(tester);
      s.selfStatus = 503;
      await press(tester, find.text('دفعت واستلمت الطلب'));
      await press(tester, find.text('أيوه'));
      expect(s.paid, isTrue);
      expect(find.text('استلم من كل المحلات الأول'), findsNothing);
      expect(find.text('سلّم للعميل'), findsOneWidget);
      expect(find.text('سلّم الطلب وحصّل الفلوس'), findsOneWidget);
      expect(find.text('خُد من العميل كاش'), findsOneWidget);
      // The next read that goes through brings the step itself back.
      s.selfStatus = 200;
      await s.refresh(tester);
      expect(find.textContaining('سلّمت وحصّلت'), findsOneWidget);
      await s.close(tester);
    },
  );

  testWidgets(
    'a refused accept keeps the trip in hand and says that the road is the reason',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()
        ..accept = 503
        ..acceptMessage =
            'No safe route meets precedence, capacity, readiness and deadlines';
      await s.show(tester);
      expect(find.text('استلم من كشري تجريبي'), findsOneWidget);
      await press(tester, find.text('اقبل الطلب'));
      expect(find.text('استلم من كشري تجريبي'), findsOneWidget);
      expect(find.text('اقبل الطلب'), findsOneWidget);
      expect(find.textContaining('مش قادرين نحسب الطريق'), findsOneWidget);
      expect(find.textContaining('مش مفعّلة'), findsNothing);
      for (final status in [403, 404]) {
        s.accept = status;
        await press(tester, find.text('اقبل الطلب'));
        expect(
          find.text('استلم من كشري تجريبي'),
          findsOneWidget,
          reason: '$status on an action',
        );
      }
      // The page's own read: a service that does not answer keeps the trip, a revoked account does not.
      s.selfStatus = 503;
      await s.refresh(tester);
      expect(find.text('استلم من كشري تجريبي'), findsOneWidget);
      s.selfStatus = 403;
      await s.refresh(tester);
      expect(find.text('استلم من كشري تجريبي'), findsNothing);
      expect(find.text('اقبل الطلب'), findsNothing);
      await s.close(tester);
    },
  );

  testWidgets(
    'accepting again after a lost answer is the same request, and the order opens',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()
        ..inHand = false
        ..dropAnswer = true;
      await s.show(tester, gps: FakeSource()..first = at(27.55, 30.8));
      // The phone shares its place, as on any working day.
      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      await press(tester, find.text('اقبل الطلب'));
      expect(find.textContaining('مفيش اتصال بالخدمة'), findsOneWidget);
      await press(tester, find.text('اقبل الطلب'));
      expect(s.keys['accept'], hasLength(2));
      expect(s.keys['accept']!.toSet(), hasLength(1), reason: 'the same key');
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(find.byType(Notice), findsNothing);
      await s.close(tester);
    },
  );

  testWidgets(
    'a "taken" answer about an order already in this trip opens it without an error',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()..inHand = false;
      await s.show(tester);
      // Accepted by the lost answer meanwhile; an older service then refuses the second try.
      s
        ..taken = true
        ..accept = 409
        ..acceptMessage = 'Another Rider already took this order';
      await press(tester, find.text('اقبل الطلب'));
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(find.textContaining('مندوب تاني'), findsNothing);
      await s.close(tester);
    },
  );

  testWidgets('rejecting an offer that is gone takes its card away', (
    tester,
  ) async {
    tallPhone(tester);
    final s = RiderService()..reject = 409;
    await s.show(tester);
    s.offerOpen = false;
    await press(tester, find.text('مش هقدر'));
    expect(find.text('اقبل الطلب'), findsNothing);
    expect(find.textContaining('البيانات اتغيّرت'), findsOneWidget);
    expect(find.text('استلم من كشري تجريبي'), findsOneWidget);
    await s.close(tester);
  });

  testWidgets(
    'a paid shop leaves the trip even when the next route read fails, and comes back when the service says so',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()..offerOpen = false;
      await s.show(tester);
      s.routeStatus = 429;
      await press(tester, find.text('دفعت واستلمت الطلب'));
      await press(tester, find.text('أيوه'));
      expect(find.text('استلم من كشري تجريبي'), findsNothing);
      expect(find.text('سلّم للعميل'), findsOneWidget);
      expect(find.textContaining('سلّمت وحصّلت'), findsOneWidget);
      expect(find.byType(FlutterMap), findsOneWidget);
      expect(find.textContaining('المسار ماتحدثش'), findsOneWidget);

      // Staff undid the payment: the service's stops are the trip again, and paying is a new request.
      s
        ..routeStatus = 200
        ..paid = false;
      await s.refresh(tester);
      expect(find.text('استلم من كشري تجريبي'), findsOneWidget);
      expect(find.textContaining('المسار ماتحدثش'), findsNothing);
      await press(tester, find.text('دفعت واستلمت الطلب'));
      await press(tester, find.text('أيوه'));
      expect(s.keys['payment']!.toSet(), hasLength(2));
      expect(find.text('سلّم للعميل'), findsOneWidget);
      await s.close(tester);
    },
  );

  testWidgets(
    'an unpaid shop the route has no stop for is paid on the orders screen',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()
        ..offerOpen = false
        ..shopStopGone = true;
      await s.show(tester);
      await press(tester, find.text('استلم من كل المحلات الأول'));
      expect(find.byType(RiderLiveScreen), findsOneWidget);
      Navigator.of(tester.element(find.byType(RiderLiveScreen))).pop();
      await tester.pumpAndSettle();
      await s.close(tester);
    },
  );

  testWidgets(
    'a delivered last order leaves the map even when the next read fails',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()
        ..offerOpen = false
        ..paid = true;
      await s.show(tester);
      s.selfStatus = 503;
      await press(tester, find.textContaining('سلّمت وحصّلت'));
      await press(tester, find.text('أيوه'));
      Navigator.of(tester.element(find.byType(DeliveredScreen))).pop();
      await tester.pumpAndSettle();
      expect(find.byType(FlutterMap), findsNothing);
      // The next order comes with another offer waiting: the list of offers, not its map.
      s
        ..selfStatus = 200
        ..offerOpen = true
        ..paid = false
        ..delivered = false;
      await s.refresh(tester);
      expect(find.text('اقبل الطلب'), findsOneWidget);
      expect(find.byType(FlutterMap), findsNothing);
      // The work in hand is above the offer that waits.
      expect(
        tester.getTopLeft(find.text('الرحلة الشغالة')).dy,
        lessThan(tester.getTopLeft(find.text('طلب من محل')).dy),
      );
      await s.close(tester);
    },
  );

  testWidgets('a finished delivery is read into «فلوسي» while it is open', (
    tester,
  ) async {
    tallPhone(tester);
    var now = DateTime.now();
    final s = RiderService()
      ..offerOpen = false
      ..figures = true;
    await s.show(tester, clock: () => now);
    expect(s.figuresReads, 0, reason: 'the page of orders asks for no money');
    await openTab(tester, 'فلوسي');
    final before = s.figuresReads;
    expect(before, greaterThan(0));
    Future<void> nextRead() async {
      final reads = s.routeReads;
      now = now.add(const Duration(seconds: 16));
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();
      expect(s.routeReads, reads + 1);
    }

    // Finished on another screen (a parcel, the orders' screen): the next read of the page notices.
    s.delivered = true;
    await nextRead();
    final after = s.figuresReads;
    expect(after, greaterThan(before));
    await nextRead();
    expect(s.figuresReads, after, reason: 'only when a job ended');
    await s.close(tester);
  });

  testWidgets('nearby requests are read with the page', (tester) async {
    tallPhone(tester);
    final s = RiderService()..anything = true;
    await s.show(tester);
    final reads = s.boardReads;
    await s.refresh(tester);
    expect(s.boardReads, reads + 1);
    await s.close(tester);
  });

  testWidgets(
    'an offer notice opens the offers and a notice about the trip opens its map, from any tab',
    (tester) async {
      tallPhone(tester);
      final s = RiderService();
      await s.show(tester);
      for (final (title, map) in [
        ('عرض توصيل جديد', false),
        ('المحل جهّز الطلب', true),
      ]) {
        await press(tester, find.text('حسابي').last);
        await press(tester, find.text('الإشعارات').first);
        await press(tester, find.text(title));
        expect(find.text('بيانات حسابي'), findsNothing);
        expect(
          find.text('اقبل الطلب'),
          map ? findsNothing : findsOneWidget,
          reason: title,
        );
        expect(
          find.byType(FlutterMap),
          map ? findsOneWidget : findsNothing,
          reason: title,
        );
      }
      await s.close(tester);
    },
  );

  testWidgets(
    'the back button closes the map, then goes to the first tab, then leaves',
    (tester) async {
      tallPhone(tester);
      var left = 0;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'SystemNavigator.pop') left++;
          return null;
        },
      );
      final s = RiderService();
      await s.show(tester, map: true);
      Future<void> back() async {
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
      }

      await back();
      expect(find.byType(FlutterMap), findsNothing);
      expect(find.text('اقبل الطلب'), findsOneWidget);
      await press(tester, find.text('فلوسي'));
      expect(find.text('اقبل الطلب'), findsNothing);
      await back();
      expect(find.text('اقبل الطلب'), findsOneWidget);
      expect(left, 0);
      await back();
      expect(left, 1);
      await s.close(tester);
    },
  );

  testWidgets('a problem opens on the kind the Rider tapped', (tester) async {
    tallPhone(tester);
    final s = RiderService();
    await s.show(tester);
    for (final topic in ['PAYMENT', 'SHOP']) {
      await press(tester, find.text('فيه مشكلة في الطلب؟'));
      await press(tester, find.text(supportTopics[topic]!));
      expect(
        tester
            .widgetList<ChoicePill>(find.byType(ChoicePill))
            .where((pill) => pill.selected)
            .map((pill) => pill.label),
        [supportTopics[topic]],
      );
      Navigator.of(tester.element(find.byType(ChoicePill).first)).pop();
      await tester.pumpAndSettle();
    }
    await s.close(tester);
  });

  testWidgets('the order\'s code is read before the number of its products', (
    tester,
  ) async {
    tallPhone(tester);
    final s = RiderService()..products = 4;
    await s.show(tester);
    final line = tester.renderObject<RenderParagraph>(
      find.textContaining('4 منتجات'),
    );
    double left(String part) {
      final at = line.text.toPlainText().indexOf(part);
      return line
          .getBoxesForSelection(
            TextSelection(baseOffset: at, extentOffset: at + part.length),
          )
          .first
          .left;
    }

    expect(left('RDER'), greaterThan(left('4')));
    await s.close(tester);
  });

  testWidgets('on a short phone the card on top hides no stop', (tester) async {
    tester.view.physicalSize = const Size(360, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final s = RiderService()..offerOpen = false;
    await s.show(tester);
    await tester.tap(find.byTooltip('كل محطات المسار'));
    await tester.pumpAndSettle();
    final card = tester.getRect(
      find
          .ancestor(
            of: find.text('رايح للمحل'),
            matching: find.byType(Material),
          )
          .first,
    );
    // The customer is the northern stop; its pin is 38 px high.
    final pin = tester.getCenter(find.byIcon(Icons.home)).dy - 19;
    expect(pin, greaterThan(card.bottom));
    await s.close(tester);
  });

  testWidgets('a phone held sideways still shows the stops, not the world', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(780, 360);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final s = RiderService()..offerOpen = false;
    await s.show(tester);
    MapCamera camera() =>
        MapCamera.of(tester.element(find.byType(MarkerLayer).first));
    expect(camera().zoom, greaterThan(8));
    await tester.tap(find.byTooltip('كل محطات المسار'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(camera().zoom, greaterThan(8));
    expect(tester.takeException(), isNull);
    await s.close(tester);
  });
}
