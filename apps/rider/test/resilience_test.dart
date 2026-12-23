import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:material_ui/material_ui.dart';

import 'connected_test.dart' show app, response;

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
      expect(find.text('مفيش اتصال بالإنترنت'), findsOneWidget);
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
      expect(find.text('مفيش اتصال بالإنترنت'), findsNothing);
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
      expect(find.text('مفيش اتصال بالإنترنت'), findsNothing);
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
    await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
    await tester.pumpAndSettle();
    expect(find.text('سلّم للعميل'), findsOneWidget);

    routeStatus = 429;
    await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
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
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      expect(sent, isEmpty);
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      if (!simulated) {
        // A real build explains location sharing first; nothing is sent until the Rider agrees.
        expect(find.text('نشارك موقعك وانت بتستقبل عروض؟'), findsOneWidget);
        expect(sent, isEmpty);
        // The phone's location service is off.
        for (final name in [
          'flutter.baseflow.com/geolocator',
          'flutter.baseflow.com/geolocator_android',
        ]) {
          tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
            MethodChannel(name),
            (call) async =>
                call.method == 'isLocationServiceEnabled' ? false : null,
          );
        }
        await tester.tap(find.text('موافق، اتصل'));
        await tester.pumpAndSettle();
        // No GPS in a widget test: the app turns receiving straight off rather than stay online without a position.
        expect(sent, [
          'rider/availability {"online":true,"locationConsent":true}',
          'rider/availability {"online":false,"locationConsent":false}',
        ]);
        expect(find.textContaining('GPS'), findsOneWidget);
      } else {
        await tester.tap(find.text('رجوع'));
        await tester.pumpAndSettle();
        expect(sent, isEmpty);
        await tester.tap(find.byType(Switch));
        await tester.pumpAndSettle();
        await tester.tap(find.text('موافق، اتصل'));
        await tester.pumpAndSettle();
        expect(sent, [
          'rider/availability {"online":true,"locationConsent":true}',
          'rider/location {"latitude":27.0,"longitude":31.0}',
        ]);
        expect(find.text('طلب من 2 محلات'), findsOneWidget);
        expect(find.textContaining('24.00'), findsOneWidget);
        expect(find.textContaining('150.50'), findsOneWidget);
        expect(find.text('2.5 كم'), findsOneWidget);
        expect(find.text('مخبز البركة'), findsOneWidget);
        expect(find.text('خضار الحاج علي'), findsOneWidget);
        await tester.tap(find.byType(Switch));
        await tester.pumpAndSettle();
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
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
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
}
