import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/notifications_screen.dart';

import 'english_check.dart';

/// The tappable part of one notice row; its `onTap` is null when the notice opens nothing here.
InkWell _row(WidgetTester tester, String id) => tester.widget<InkWell>(
  find.descendant(
    of: find.byKey(ValueKey('notice-$id')),
    matching: find.byType(InkWell),
  ),
);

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
      // A new notice: the red dot, and «قريت الكل» reads it without opening it.
      expect(find.byKey(const ValueKey('unread-notice-1')), findsOneWidget);
      expect(find.text('إشعارات جديدة: 1'), findsOneWidget);
      await tester.tap(find.text('قريت الكل'));
      await tester.pumpAndSettle();
      expect(read, true);
      expect(find.byKey(const ValueKey('unread-notice-1')), findsNothing);
      expect(find.text('قريت كل الإشعارات'), findsOneWidget);
      expect(find.text('قريت الكل'), findsNothing);
      revoked = true;
      await tester.tap(find.byTooltip('تحديث الإشعارات'));
      await tester.pumpAndSettle();
      expect(find.text('تحديث تجريبي آمن'), findsNothing);
      expect(find.byKey(const ValueKey('notice-notice-1')), findsNothing);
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
      // A notice of a kind this app does not know is shown, and opens nothing.
      expect(_row(tester, 'unknown').onTap, isNull);
      await tester.tap(find.text('طلب تجريبي اتسجل'));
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
      await tester.tap(find.byKey(const ValueKey('notice-live')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('notice-sandbox')));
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
      expect(find.byKey(const ValueKey('unread-offer-notice')), findsOneWidget);
      await tester.tap(find.text('عرض تجريبي'));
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
      await tester.tap(find.byKey(const ValueKey('notice-RIDE')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('notice-RIDER_RIDE')));
      await tester.pumpAndSettle();
      expect(opened, ['ride:ride-RIDE', 'ride:ride-RIDER_RIDE']);
      // An app that cannot open rides shows the notice without an action, and never opens it as an order or a chat.
      await tester.pumpWidget(screen(rides: false));
      await tester.pumpAndSettle();
      expect(_row(tester, 'RIDE').onTap, isNull);
      expect(_row(tester, 'RIDER_RIDE').onTap, isNull);
      expect(find.text('تحديث مشوار تجريبي'), findsNWidgets(2));
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    '«قريت الكل» reads every new notice on screen, one call each, and leaves the others',
    (tester) async {
      final read = <String>[];
      http.Response json(Object value, [int status = 200]) => http.Response(
        jsonEncode(value),
        status,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          final path = request.url.path;
          if (path.endsWith('login')) {
            return json({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (path.endsWith('me')) {
            return json({
              'id': 'synthetic',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          if (request.method == 'POST') {
            read.add(path.split('/').reversed.elementAt(1));
            return json({'read': true});
          }
          return json({
            'items': [
              for (final id in ['n1', 'n2', 'n3'])
                {
                  'id': id,
                  'kind': 'ORDER_CREATED',
                  'resourceType': 'ORDER',
                  'isSandbox': true,
                  'title': 'تحديث $id',
                  'orderId': 'order-$id',
                  'channel': 'order',
                  'read': id == 'n3' || read.contains(id),
                  'createdAt': '2026-12-17T13:05:00.000Z',
                },
            ],
            'nextBefore': null,
            'unreadOnPage': 2,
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
      expect(find.text('إشعارات جديدة: 2'), findsOneWidget);
      expect(find.byKey(const ValueKey('unread-n1')), findsOneWidget);
      expect(find.byKey(const ValueKey('unread-n2')), findsOneWidget);
      expect(find.byKey(const ValueKey('unread-n3')), findsNothing);
      await tester.tap(find.byKey(const ValueKey('read-all')));
      await tester.pumpAndSettle();
      expect(read, ['n1', 'n2']);
      expect(find.text('قريت كل الإشعارات'), findsOneWidget);
      expect(find.byKey(const ValueKey('read-all')), findsNothing);
      expect(find.byKey(const ValueKey('unread-n1')), findsNothing);
      expect(find.byKey(const ValueKey('unread-n2')), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  group('«اطلب أي حاجة» and older notices', () {
    Json notice(int n, {Json change = const {}}) => {
      'id': 'n$n',
      'kind': 'ORDER_CREATED',
      'resourceType': 'ORDER',
      'isSandbox': true,
      'title': 'تحديث رقم $n',
      'orderId': 'order-$n',
      'channel': 'order',
      'read': true,
      'createdAt': '2026-12-17T13:05:00.000Z',
      ...change,
    };

    /// A signed-in customer whose notices are answered by [page]; every address asked for is kept in [asked]. The
    /// answer to a notice that was read waits for [reading].
    Future<TayarakApi> customer(
      List<Uri> asked,
      Json Function(Uri url) page, {
      Future<void>? reading,
    }) async {
      http.Response json(Object value) => http.Response(
        jsonEncode(value),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((request) async {
          final path = request.url.path;
          if (path.endsWith('login')) {
            return json({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (path.endsWith('me')) {
            return json({
              'id': 'synthetic',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          asked.add(request.url);
          if (request.method == 'POST') {
            await reading;
            return json({'read': true});
          }
          if (path.endsWith('/chat')) {
            return json({
              'items': <Object>[],
              'kind': 'ANYTHING',
              'closed': false,
              'isSandbox': false,
              'unreadCount': 0,
              'nextBefore': null,
            });
          }
          return json(page(request.url));
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password only',
        requiredRole: 'CUSTOMER',
      );
      return api;
    }

    Widget screen(Widget home) => MaterialApp(
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: home,
    );

    testWidgets(
      'a notice opens its request, a message its conversation, and neither needs an order',
      (tester) async {
        final asked = <Uri>[], opened = <String>[];
        final api = await customer(
          asked,
          (_) => {
            'items': [
              for (final (n, kind) in [
                (1, 'ANYTHING_BUDGET_REQUEST'),
                (2, 'ANYTHING_CHAT_MESSAGE'),
              ])
                notice(
                  n,
                  change: {
                    'kind': kind,
                    'resourceType': 'ANYTHING',
                    'anythingOrderId': 'any-$n',
                    'channel': 'anything',
                    'read': false,
                  },
                )..remove('orderId'),
            ],
            'nextBefore': null,
          },
        );
        await tester.pumpWidget(
          screen(
            NotificationsScreen(
              api: api,
              onAnything: (context, id) async => opened.add(id),
            ),
          ),
        );
        await tester.pumpAndSettle();
        // The service sends these rows only to an app that asks for them.
        expect(asked.single.queryParameters['anything'], '1');
        await tester.tap(find.text('تحديث رقم 1'));
        await tester.pumpAndSettle();
        expect(opened, ['any-1']);
        expect(asked.map((u) => u.path), contains(endsWith('/n1/read')));
        await tester.tap(find.text('تحديث رقم 2'));
        await tester.pumpAndSettle();
        expect(find.byType(ChatScreen), findsOneWidget);
        expect(
          asked.map((u) => u.path),
          contains(endsWith('anything/orders/any-2/chat')),
        );
        expect(opened, hasLength(1));
        await tester.pumpWidget(const SizedBox());
        // A screen without a way to open requests shows the notice and does nothing with it.
        await tester.pumpWidget(screen(NotificationsScreen(api: api)));
        await tester.pumpAndSettle();
        expect(_row(tester, 'n1').onTap, isNull);
        await tester.pumpWidget(const SizedBox());
        api.close();
      },
    );

    testWidgets(
      'a notice tapped twice on a slow network opens once, and the line says that it is on its way',
      (tester) async {
        final asked = <Uri>[], opened = <String>[];
        final answer = Completer<void>();
        final api = await customer(
          asked,
          (_) => {
            'items': [
              for (final n in [1, 2]) notice(n, change: {'read': false}),
            ],
            'nextBefore': null,
          },
          reading: answer.future,
        );
        await tester.pumpWidget(
          screen(
            NotificationsScreen(
              api: api,
              onOrder: (context, id) async => opened.add(id),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.byType(LinearProgressIndicator), findsNothing);
        await tester.tap(find.text('تحديث رقم 1'));
        await tester.tap(find.text('تحديث رقم 1'));
        await tester.pump();
        final line = find.byType(LinearProgressIndicator).evaluate().length;
        await tester.tap(find.text('تحديث رقم 2'));
        await tester.pump();
        expect(opened, isEmpty);
        answer.complete();
        await tester.pumpAndSettle();
        expect(opened, ['order-1']);
        expect(line, 1);
        expect(find.byType(LinearProgressIndicator), findsNothing);
        // The next notice opens as usual.
        await tester.tap(find.text('تحديث رقم 2'));
        await tester.pumpAndSettle();
        expect(opened, ['order-1', 'order-2']);
        await tester.pumpWidget(const SizedBox());
        api.close();
      },
    );

    testWidgets('older notices stay on the screen after one is opened', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(420, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final asked = <Uri>[], opened = <String>[];
      final api = await customer(asked, (url) {
        final older = url.queryParameters['before'] != null;
        return {
          'items': [
            for (final n in older ? [3, 4] : [1, 2]) notice(n),
          ],
          'nextBefore': older ? null : 'n2',
        };
      });
      await tester.pumpWidget(
        screen(
          NotificationsScreen(
            api: api,
            onOrder: (context, id) async => opened.add(id),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('إشعارات أقدم'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('تحديث رقم 4'));
      await tester.pumpAndSettle();
      expect(opened, ['order-4']);
      for (final n in [1, 2, 3, 4]) {
        expect(find.text('تحديث رقم $n'), findsOneWidget, reason: '$n');
      }
      expect(find.text('إشعارات أقدم'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      api.close();
    });

    test('every title the service writes has its English words', () {
      final titles = <String>{};
      // The notice files hold no other Arabic than their titles; in the chat files the titles start with these words.
      for (final (file, start) in [
        ('commerce/order-notices.ts', ''),
        ('logistics/dispatch-notices.ts', ''),
        ('anything/anything-notices.ts', ''),
        ('chat/chat.ts', 'عندك تحديث'),
        ('chat/pharmacy-chat.ts', 'رسالة جديدة'),
      ]) {
        final source = File('../../apps/api/src/$file')
            .readAsStringSync()
            .replaceAll(RegExp(r'/\*[\s\S]*?\*/|(?<!:)//.*'), '');
        final found = RegExp("'($start[^'\n]*[\u0600-\u06FF][^'\n]*)'")
            .allMatches(source)
            .map((m) => m[1]!)
            .toSet();
        expect(found, isNotEmpty, reason: file);
        titles.addAll(found);
      }
      useEnglish();
      expect(
        [
          for (final title in titles)
            if (tr(title).contains(RegExp(r'[\u0600-\u06FF]'))) title,
        ],
        isEmpty,
        reason: 'add them to lib/l10n/en_d.dart',
      );
    });
  });
}
