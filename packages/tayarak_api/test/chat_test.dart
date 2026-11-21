import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/chat_screen.dart';

void main() {
  testWidgets(
    'uncertain send retries the same key/text; history is literal and acknowledgement explicit',
    (tester) async {
      final keys = <String>[], sent = <String>[];
      var acknowledgements = 0, reads = 0;
      http.Response json(Object body, [int status = 200]) => http.Response(
        jsonEncode(body),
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
              'role': 'CUSTOMER',
              'displayName': 'تجريبي',
            });
          }
          if (request.url.path.endsWith('/read')) {
            acknowledgements++;
            return json({'acknowledged': true});
          }
          if (request.method == 'POST') {
            keys.add(request.headers['Idempotency-Key']!);
            sent.add(jsonDecode(request.body)['text']);
            return keys.length == 1
                ? json({}, 500)
                : json({'id': 'one', 'sequence': 1});
          }
          reads++;
          return json({
            'items': [
              {
                'id': 'one',
                'sequence': 1,
                'body': '<script>synthetic</script>',
                'mine': false,
                'senderRole': 'RIDER',
                'createdAtCairo': 'وقت تجريبي',
              },
            ],
            'isSandbox': true,
            'closed': false,
            'unreadCount': 1,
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
          home: ChatScreen(
            api: api,
            orderId: 'order',
            channel: 'rider',
            title: 'تجربة',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('<script>synthetic</script>'), findsOneWidget);
      expect(acknowledgements, 0);
      await tester.enterText(find.byType(TextField), 'رسالة تجريبية');
      await tester.ensureVisible(find.text('إرسال'));
      await tester.tap(find.text('إرسال'));
      await tester.pumpAndSettle();
      expect(find.text('إعادة تأكيد نفس الرسالة'), findsOneWidget);
      await tester.ensureVisible(find.text('إعادة تأكيد نفس الرسالة'));
      await tester.tap(find.text('إعادة تأكيد نفس الرسالة'));
      await tester.pumpAndSettle();
      expect(keys.length, 2);
      expect(keys[0], keys[1]);
      expect(sent[0], sent[1]);
      expect(reads, 2);
      await tester.ensureVisible(find.text('تأكيد قراءة الرسائل المعروضة'));
      await tester.tap(find.text('تأكيد قراءة الرسائل المعروضة'));
      await tester.pumpAndSettle();
      expect(acknowledgements, 1);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
