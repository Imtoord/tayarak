// «اسأل المحل»: questions and photos to a shop before ordering (owner, 18 December 2026; docs/production/SHOP_CHAT.md).
import 'dart:convert';

import 'package:tayarak_customer/shop_chat_button.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> customer({
  required bool open,
  required List<String> calls,
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      final path = request.url.path;
      calls.add('${request.method} ${path.replaceFirst('/api/', '')}');
      if (path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('auth/me')) {
        return json({'id': 'me', 'role': 'CUSTOMER', 'displayName': 'تجريبي'});
      }
      if (path.endsWith('pharmacy-chats/shops/b1')) {
        return json({
          'open': open,
          'conversationId': null,
          'unread': 0,
          'retentionDays': 30,
        });
      }
      if (path.endsWith('pharmacy-chats') && request.method == 'POST') {
        return json({
          'id': 'c1',
          'branchId': 'b1',
          'pharmacyName': 'كشري العربي',
          'category': 'RESTAURANT',
          'created': true,
        }, 201);
      }
      if (path.endsWith('pharmacy-chats/c1/chat')) {
        return json({
          'kind': 'SHOP',
          'items': [],
          'closed': false,
          'retentionDays': 30,
          'unreadCount': 0,
          'peerReadSequence': 0,
          'nextBefore': null,
        });
      }
      return json({'items': []});
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password',
    requiredRole: 'CUSTOMER',
  );
  return api;
}

Widget app(TayarakApi api) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: Scaffold(
    body: ShopChatButton(api: api, branchId: 'b1', shopName: 'كشري العربي'),
  ),
);

void main() {
  testWidgets('no button where shop chat is closed', (tester) async {
    final api = await customer(open: false, calls: []);
    await tester.pumpWidget(app(api));
    await tester.pumpAndSettle();
    expect(find.text('اسأل المحل'), findsNothing);
  });

  testWidgets(
    'where it is open: «اسأل المحل» starts the conversation and opens it as a shop chat',
    (tester) async {
      final calls = <String>[];
      final api = await customer(open: true, calls: calls);
      await tester.pumpWidget(app(api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('اسأل المحل'));
      await tester.pumpAndSettle();
      expect(calls, contains('POST pharmacy-chats'));
      expect(find.text('كشري العربي'), findsWidgets);
      expect(find.textContaining('للأسئلة قبل الطلب'), findsOneWidget);
      expect(
        find.textContaining('مش طلب دوا'),
        findsNothing,
        reason: 'not the pharmacy line',
      );
      expect(find.text('ممكن صورة للمنتج؟'), findsOneWidget);
    },
  );
}
