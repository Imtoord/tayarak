import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/ui.dart';

void main() {
  testWidgets(
    'uncertain send retries the same key/text; history is literal and shown messages count as read',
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
      expect(acknowledgements, 1);
      await tester.enterText(find.byType(TextField), 'رسالة تجريبية');
      await tester.pump();
      await tester.ensureVisible(find.byTooltip('إرسال'));
      await tester.tap(find.byTooltip('إرسال'));
      await tester.pumpAndSettle();
      expect(find.text('ابعت نفس الرسالة تاني'), findsOneWidget);
      await tester.ensureVisible(find.text('ابعت نفس الرسالة تاني'));
      await tester.tap(find.text('ابعت نفس الرسالة تاني'));
      await tester.pumpAndSettle();
      expect(keys.length, 2);
      expect(keys[0], keys[1]);
      expect(sent[0], sent[1]);
      expect(reads, 2);
      // Waiting for the next refresh never blocks or clears what is being typed.
      await tester.enterText(find.byType(TextField), 'مسودة');
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(reads, 3);
      expect(find.text('مسودة'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'the app\'s quick replies follow the built-in ones; a tap sends that text once',
    (tester) async {
      final chat = await _chat();
      addTearDown(chat.api.close);
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          home: ChatScreen(
            api: chat.api,
            orderId: 'order',
            channel: 'rider',
            title: 'تجربة',
            quickReplies: const ['أنا قدام البيت', '5 دقايق وأوصل'],
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('quick-replies')), findsOneWidget);
      expect(find.text('5 دقايق وأوصل'), findsOneWidget);
      expect(
        find.text('أنا مستني تحت'),
        findsOneWidget,
        reason: 'the package list stays, and the app adds to it',
      );
      await tester.ensureVisible(find.text('أنا قدام البيت'));
      await tester.tap(find.text('أنا قدام البيت'));
      await tester.pumpAndSettle();
      expect(chat.sent, ['أنا قدام البيت']);
      expect(chat.keys, hasLength(1));
      // What was being typed is not a reply: the row hides while there is a draft.
      await tester.enterText(find.byType(TextField), 'مسودة');
      await tester.pump();
      expect(find.byKey(const ValueKey('quick-replies')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('no quick replies in a closed conversation', (tester) async {
    final chat = await _chat(closed: true);
    addTearDown(chat.api.close);
    await tester.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        home: ChatScreen(
          api: chat.api,
          orderId: 'order',
          channel: 'rider',
          title: 'تجربة',
          quickReplies: const ['أنا قدام البيت'],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('quick-replies')), findsNothing);
    expect(find.text('أنا قدام البيت'), findsNothing);
    expect(find.byType(TextField), findsNothing);
    expect(find.textContaining('المحادثة مقفولة دلوقتي'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'without the app\'s replies the short list for the two sides stays',
    (tester) async {
      final chat = await _chat();
      addTearDown(chat.api.close);
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          home: ChatScreen(
            api: chat.api,
            orderId: 'order',
            channel: 'rider',
            title: 'تجربة',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('أنا مستني تحت'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'mine at the start side in red, theirs at the end side in grey; nothing overflows at twice the text size',
    (tester) async {
      tester.view.physicalSize = const Size(1170, 2532);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final chat = await _chat();
      addTearDown(chat.api.close);
      await tester.pumpWidget(
        MaterialApp(
          theme: tayarakTheme(),
          builder: (context, child) => Directionality(
            textDirection: TextDirection.rtl,
            child: MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: const TextScaler.linear(2)),
              child: child!,
            ),
          ),
          home: ChatScreen(
            api: chat.api,
            orderId: 'order',
            channel: 'rider',
            title: 'كلّم المندوب',
            quickReplies: const ['أنا قدام البيت', '5 دقايق وأوصل'],
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final width = tester.view.physicalSize.width / 3;
      // Right to left: the start side is the right one.
      final mine = tester.getRect(find.byKey(const ValueKey('message-two')));
      final theirs = tester.getRect(find.byKey(const ValueKey('message-one')));
      expect(mine.right, closeTo(width - 16, 1));
      expect(theirs.left, closeTo(16, 1));
      await tester.pumpWidget(const SizedBox());
    },
  );
}

/// A customer ↔ Rider conversation with one message from each side; what is posted is kept.
Future<({TayarakApi api, List<String> sent, List<String> keys})> _chat({
  bool closed = false,
}) async {
  final sent = <String>[], keys = <String>[];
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
        return json({'acknowledged': true});
      }
      if (request.method == 'POST') {
        keys.add(request.headers['Idempotency-Key']!);
        sent.add(jsonDecode(request.body)['text'] as String);
        return json({'id': 'new', 'sequence': 3}, 201);
      }
      return json({
        'items': [
          {
            'id': 'one',
            'sequence': 1,
            'body': 'أنا في الطريق',
            'kind': 'TEXT',
            'mine': false,
            'senderRole': 'RIDER',
            'createdAtCairo': '10/12/2026، 12:01 م',
          },
          {
            'id': 'two',
            'sequence': 2,
            'body': 'تمام',
            'kind': 'TEXT',
            'mine': true,
            'senderRole': 'CUSTOMER',
            'createdAtCairo': '10/12/2026، 12:02 م',
          },
        ],
        'isSandbox': true,
        'closed': closed,
        'unreadCount': 0,
        'peerReadSequence': 2,
        'nextBefore': null,
      });
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password only',
    requiredRole: 'CUSTOMER',
  );
  return (api: api, sent: sent, keys: keys);
}
