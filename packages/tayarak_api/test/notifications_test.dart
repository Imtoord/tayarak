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
      await tester.pumpWidget(MaterialApp(home: NotificationsScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('تحديث تجريبي آمن'), findsOneWidget);
      expect(read, false);
      await tester.tap(find.text('تعليم الإشعار كمقروء'));
      await tester.pumpAndSettle();
      expect(read, true);
      expect(find.text('مقروء'), findsOneWidget);
      revoked = true;
      await tester.tap(find.byTooltip('تحديث الإشعارات'));
      await tester.pumpAndSettle();
      expect(find.text('تحديث تجريبي آمن'), findsNothing);
      expect(find.text('فتح المحادثة المصرح بيها'), findsNothing);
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
          home: NotificationsScreen(
            api: api,
            onOrder: (context, id) async {
              opened = id;
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      final actions = find.widgetWithText(
        TextButton,
        'فتح تحديث الطلب المصرح بيه',
      );
      expect(actions, findsNWidgets(2));
      expect(tester.widget<TextButton>(actions.last).onPressed, isNull);
      await tester.tap(actions.first);
      await tester.pumpAndSettle();
      expect(opened, 'safe-order');
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
