import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/notifications_screen.dart';

void main() {
  testWidgets(
    'inbox acknowledges only selected notice and clears revoked content',
    (tester) async {
      var revoked = false, read = false;
      http.Response json(Object value, [int status = 200]) => http.Response(
        jsonEncode(value),
        status,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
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
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'synthetic',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          if (request.url.path.endsWith('/notice-1/read')) {
            expect(request.method, 'POST');
            read = true;
            return json({'read': true});
          }
          expect(request.url.path, '/api/notifications');
          if (revoked) {
            return json({}, 403);
          }
          return json({
            'items': [
              {
                'id': 'notice-1',
                'kind': 'CHAT_MESSAGE',
                'title': 'تحديث تجريبي آمن',
                'orderId': 'synthetic-order',
                'channel': 'rider',
                'read': read,
              },
            ],
            'nextBefore': null,
            'unreadOnPage': read ? 0 : 1,
          });
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password only',
        requiredRole: 'CUSTOMER',
      );
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: NotificationsScreen(api: api),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('تحديث تجريبي آمن'), findsOneWidget);
      expect(read, false);
      await tester.tap(find.text('قريته'));
      await tester.pumpAndSettle();
      expect(read, true);
      expect(find.text('اتقرا'), findsOneWidget);
      revoked = true;
      await tester.tap(find.byTooltip('تحديث الإشعارات'));
      await tester.pumpAndSettle();
      expect(find.text('تحديث تجريبي آمن'), findsNothing);
      expect(find.text('افتح المحادثة'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'order notice uses typed order callback and unknown resource stays disabled',
    (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      String? opened;
      http.Response json(Object value) => http.Response(
        jsonEncode(value),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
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
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'synthetic',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          expect(request.method, 'GET');
          expect(request.url.path, '/api/notifications');
          return json({
            'items': [
              {
                'id': 'order-notice',
                'kind': 'ORDER_CREATED',
                'resourceType': 'ORDER',
                'title': 'طلب تجريبي اتسجل',
                'orderId': 'safe-order',
                'channel': 'order',
                'read': true,
              },
              {
                'id': 'unknown',
                'kind': 'UNKNOWN',
                'resourceType': 'UNKNOWN',
                'title': 'تحديث غير مدعوم',
                'orderId': 'unsafe',
                'channel': 'unknown',
                'read': true,
              },
            ],
            'nextBefore': null,
          });
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password only',
        requiredRole: 'CUSTOMER',
      );
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: NotificationsScreen(
            api: api,
            onOrder: (context, id) async {
              opened = id;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      final actions = find.widgetWithText(TextButton, 'افتح');
      expect(actions, findsNWidgets(2));
      expect(tester.widget<TextButton>(actions.last).onPressed, isNull);
      await tester.tap(actions.first);
      await tester.pumpAndSettle();
      expect(opened, 'safe-order');
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'a real-order notice opens the real orders, a sandbox one the order page',
    (tester) async {
      final opened = <String>[];
      http.Response json(Object value) => http.Response(
        jsonEncode(value),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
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
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'synthetic',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          if (request.method == 'POST') return json({'read': true});
          return json({
            'items': [
              for (final live in [true, false])
                {
                  'id': live ? 'live' : 'sandbox',
                  'kind': 'LIVE_DELIVERED',
                  'resourceType': 'ORDER',
                  'isSandbox': !live,
                  'title': live ? 'طلبك اتسلّم' : 'طلب تجريبي',
                  'orderId': live ? 'real-order' : 'sandbox-order',
                  'channel': 'order',
                  'read': true,
                },
            ],
            'nextBefore': null,
          });
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password only',
        requiredRole: 'CUSTOMER',
      );
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: NotificationsScreen(
            api: api,
            onOrder: (context, id) async => opened.add('order:$id'),
            onLiveOrder: (context, id) async => opened.add('live:$id'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final actions = find.widgetWithText(TextButton, 'افتح');
      await tester.tap(actions.first);
      await tester.pumpAndSettle();
      await tester.tap(actions.last);
      await tester.pumpAndSettle();
      expect(opened, ['live:real-order', 'order:sandbox-order']);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'offer notice refreshes typed rider work without opening a conversation',
    (tester) async {
      String? opened;
      http.Response json(Object value) => http.Response(
        jsonEncode(value),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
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
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'synthetic-rider',
              'displayName': 'تجريبي',
              'role': 'RIDER',
            });
          }
          if (request.url.path.endsWith('/offer-notice/read')) {
            return json({'read': true});
          }
          expect(request.url.path, '/api/notifications');
          return json({
            'items': [
              {
                'id': 'offer-notice',
                'kind': 'DISPATCH_OFFERED',
                'resourceType': 'RIDER_WORK',
                'title': 'عرض تجريبي',
                'orderId': 'opaque-order',
                'channel': 'offers',
                'read': false,
              },
            ],
            'nextBefore': null,
          });
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password only',
        requiredRole: 'RIDER',
      );
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: NotificationsScreen(
            api: api,
            onRoute: (context, id) async {
              opened = id;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('افتح'));
      await tester.pumpAndSettle();
      expect(opened, 'opaque-order');
      expect(
        Directionality.of(tester.element(find.text('عرض تجريبي'))),
        TextDirection.rtl,
      );
      expect(find.text('رسالتك'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'a ride notice opens the ride; without a way to open it, it is only read',
    (tester) async {
      final opened = <String>[];
      http.Response json(Object value) => http.Response(
        jsonEncode(value),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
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
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'synthetic',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          if (request.method == 'POST') return json({'read': true});
          return json({
            'items': [
              for (final type in ['RIDE', 'RIDER_RIDE'])
                {
                  'id': type,
                  'kind': type == 'RIDE' ? 'RIDE_ARRIVED' : 'RIDE_OFFER',
                  'resourceType': type,
                  'isSandbox': false,
                  'title': 'تحديث مشوار تجريبي',
                  'orderId': 'ride-$type',
                  'channel': type == 'RIDE' ? 'order' : 'ride',
                  'read': true,
                },
            ],
            'nextBefore': null,
          });
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password only',
        requiredRole: 'CUSTOMER',
      );
      Widget screen({bool rides = true}) => MaterialApp(
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: NotificationsScreen(
          key: ValueKey(rides),
          api: api,
          onOrder: (context, id) async => opened.add('order:$id'),
          onRide: rides ? (context, id) async => opened.add('ride:$id') : null,
        ),
      );
      await tester.pumpWidget(screen());
      await tester.pumpAndSettle();
      final actions = find.widgetWithText(TextButton, 'افتح');
      expect(actions, findsNWidgets(2));
      await tester.tap(actions.first);
      await tester.pumpAndSettle();
      await tester.tap(actions.last);
      await tester.pumpAndSettle();
      expect(opened, ['ride:ride-RIDE', 'ride:ride-RIDER_RIDE']);
      // An app that cannot open rides shows the notice without an action, and never opens it as an order or a chat.
      await tester.pumpWidget(screen(rides: false));
      await tester.pumpAndSettle();
      final disabled = find.widgetWithText(TextButton, 'افتح');
      expect(disabled, findsNWidgets(2));
      for (final button in tester.widgetList<TextButton>(disabled)) {
        expect(button.onPressed, isNull);
      }
      expect(find.text('تحديث مشوار تجريبي'), findsNWidgets(2));
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
