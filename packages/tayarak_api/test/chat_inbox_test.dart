import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

import 'english_check.dart';

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> _signedIn(
  String role,
  http.Response Function(http.Request) answer,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return _json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('me')) {
        return _json({'id': 'me', 'role': role, 'displayName': 'تجريبي'});
      }
      return answer(request);
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password only',
    requiredRole: role,
  );
  return api;
}

Json _message(
  int sequence,
  String body, {
  bool mine = false,
  String role = 'MERCHANT',
  bool staff = false,
}) => {
  'id': 'm$sequence',
  'sequence': sequence,
  'body': body,
  'kind': 'TEXT',
  'mine': mine,
  'fromStaff': staff,
  'senderRole': staff ? 'SUPPORT' : role,
  'createdAt': '2026-12-10T10:0$sequence:00.000Z',
  'createdAtCairo': '10/12/2026، 12:0$sequence م',
};

void main() {
  testWidgets(
    'a Rider talks to a shop: read receipts, support messages, quick replies and a staff hold',
    (tester) async {
      final sent = <String>[];
      var held = false;
      final api = await _signedIn('RIDER', (request) {
        if (request.url.path.endsWith('/read')) {
          return _json({'acknowledged': true});
        }
        if (request.method == 'POST') {
          sent.add(jsonDecode(request.body)['text'] as String);
          return _json({'id': 'new', 'sequence': 9}, 201);
        }
        expect(request.url.path, endsWith('orders/order-1/chat/rs-vo1'));
        return _json({
          'items': [
            _message(1, 'الطلب هيجهز كمان 5 دقايق'),
            _message(2, 'تمام', mine: true, role: 'RIDER'),
            _message(3, 'معاكم دعم طيارك', staff: true),
          ],
          'kind': 'RIDER_SHOP',
          'closed': held,
          'held': held,
          'blocked': false,
          'moderated': false,
          'isSandbox': false,
          'staffCanRead': true,
          'unreadCount': 0,
          'peerReadSequence': 2,
          'nextBefore': null,
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          home: ChatScreen(
            api: api,
            orderId: 'order-1',
            channel: 'rs-vo1',
            title: 'كلّم المحل',
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The Rider is on one side, the shop on the other.
      expect(find.text('المحل'), findsWidgets);
      expect(find.text('الطلب هيجهز كمان 5 دقايق'), findsOneWidget);
      expect(find.text('دعم طيارك'), findsOneWidget);
      expect(
        find.byIcon(Icons.done_all),
        findsOneWidget,
        reason: 'read by the shop',
      );
      expect(find.textContaining('دعم طيارك ممكن يراجع'), findsOneWidget);
      // The day heads the messages once; each message keeps only its time.
      expect(find.text('10/12/2026'), findsOneWidget);
      expect(find.text('12:01 م'), findsOneWidget);
      // A Rider's ready replies to a shop; one tap sends it.
      expect(find.text('أنا وصلت الفرع'), findsOneWidget);
      await tester.tap(find.text('أنا وصلت الفرع'));
      await tester.pumpAndSettle();
      expect(sent, ['أنا وصلت الفرع']);
      // Report is offered only on others' messages, never on support's own.
      await tester.tap(find.text('الطلب هيجهز كمان 5 دقايق'));
      await tester.pumpAndSettle();
      expect(find.text('الإبلاغ عن الرسالة'), findsOneWidget);
      await tester.tapAt(const Offset(10, 10));
      await tester.pumpAndSettle();
      await tester.tap(find.text('معاكم دعم طيارك'));
      await tester.pumpAndSettle();
      expect(find.text('انسخ الرسالة'), findsOneWidget);
      expect(find.text('الإبلاغ عن الرسالة'), findsNothing);
      await tester.tapAt(const Offset(10, 10));
      await tester.pumpAndSettle();

      held = true;
      await tester.tap(find.byTooltip('تحديث الرسايل'));
      await tester.pumpAndSettle();
      expect(find.textContaining('الدعم وقّف المحادثة'), findsOneWidget);
      expect(find.byType(TextField), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'my chats lists each conversation with its unread count and opens it',
    (tester) async {
      final api = await _signedIn('CUSTOMER', (request) {
        if (request.url.path.endsWith('/chats')) {
          return _json({
            'items': [
              {
                'orderId': 'cabcdef123456',
                'channel': 'rider',
                'kind': 'CUSTOMER_RIDER',
                'shopName': null,
                'closed': false,
                'isSandbox': false,
                'unread': 2,
                'last': _message(4, 'أنا قدام الباب', role: 'RIDER'),
              },
              {
                'orderId': 'cabcdef123456',
                'channel': 'vo1',
                'kind': 'CUSTOMER_SHOP',
                'shopName': 'بقالة النور',
                'closed': true,
                'isSandbox': false,
                'unread': 0,
                'last': null,
              },
            ],
            'unreadTotal': 2,
          });
        }
        return _json({
          'items': <Object>[],
          'closed': false,
          'isSandbox': false,
          'unreadCount': 0,
          'nextBefore': null,
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(MaterialApp(home: ChatInboxScreen(api: api)));
      await tester.pumpAndSettle();
      // A row is the name, a small chip that says which order, the last words and the unread count.
      expect(find.text('المندوب'), findsOneWidget);
      expect(find.text('طلب 123456'), findsNWidgets(2));
      expect(find.text('بقالة النور'), findsOneWidget);
      expect(find.text('أنا قدام الباب'), findsOneWidget);
      expect(find.text('2'), findsOneWidget);
      expect(
        find.text('رسايل الطلب بتتقفل بعد ما الطلب يخلص.'),
        findsOneWidget,
      );
      await tester.tap(find.text('المندوب'));
      await tester.pumpAndSettle();
      expect(find.byType(ChatScreen), findsOneWidget);
      expect(find.text('لسه مفيش رسايل.'), findsOneWidget);
      expect(find.text('أنا مستني تحت'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  test('channels name their two sides', () {
    expect(chatParties('rider'), (ChatParty.customer, ChatParty.rider));
    expect(chatParties('rs-vo1'), (ChatParty.rider, ChatParty.shop));
    expect(chatParties('vo1'), (ChatParty.customer, ChatParty.shop));
    expect(peerOf('rs-vo1', 'MERCHANT'), ChatParty.rider);
    expect(peerOf('rs-vo1', 'RIDER'), ChatParty.shop);
    expect(splitCairo('10/12/2026، 12:01 م'), ('10/12/2026', '12:01 م'));
    expect(splitCairo('12:00'), ('', '12:00'));
    expect(chatParties(anythingChatChannel), (
      ChatParty.customer,
      ChatParty.rider,
    ));
    expect(peerOf(anythingChatChannel, 'RIDER'), ChatParty.customer);
  });

  testWidgets(
    'an order-anything conversation is listed with its own title and API',
    (tester) async {
      final paths = <String>[];
      final api = await _signedIn('CUSTOMER', (request) {
        paths.add('${request.method} ${request.url.path}');
        if (request.url.path.endsWith('/chats')) {
          return _json({
            'items': [
              {
                'orderId': 'canything9876',
                'channel': 'anything',
                'kind': 'ANYTHING',
                'shopName': null,
                'closed': false,
                'isSandbox': false,
                'unread': 1,
                'last': _message(5, 'لقيت العيش', role: 'RIDER'),
              },
            ],
            'unreadTotal': 1,
          });
        }
        return _json({
          'items': <Object>[],
          'kind': 'ANYTHING',
          'closed': false,
          'isSandbox': false,
          'unreadCount': 0,
          'nextBefore': null,
        });
      });
      addTearDown(api.close);
      await tester.pumpWidget(MaterialApp(home: ChatInboxScreen(api: api)));
      await tester.pumpAndSettle();
      final about = 'اطلب أي حاجة ${orderCode('canything9876')}';
      expect(find.text('المندوب'), findsOneWidget);
      expect(find.text(about), findsOneWidget);
      expect(find.text('1'), findsOneWidget);
      await tester.tap(find.text(about));
      await tester.pumpAndSettle();
      expect(find.byType(ChatScreen), findsOneWidget);
      // The conversation keeps its full title.
      expect(find.text('المندوب • $about'), findsOneWidget);
      expect(paths, contains('GET /api/anything/orders/canything9876/chat'));
      expect(
        find.text('أنا مستني تحت'),
        findsOneWidget,
        reason: 'customer → Rider replies',
      );
      await tester.pumpWidget(const SizedBox());
    },
  );

  group('older messages and stopped conversations', () {
    /// A conversation answered by [page], which gets the `before` that was asked for.
    Future<TayarakApi> conversation(Json Function(String? before) page) =>
        _signedIn('CUSTOMER', (request) {
          if (request.method == 'POST') return _json({'acknowledged': true});
          return _json({
            'kind': 'CUSTOMER_RIDER',
            'closed': false,
            'isSandbox': false,
            'unreadCount': 0,
            'peerReadSequence': 0,
            'nextBefore': null,
            ...page(request.url.queryParameters['before']),
          });
        });

    Widget screen(TayarakApi api) => MaterialApp(
      home: ChatScreen(
        api: api,
        orderId: 'order-1',
        channel: 'rider',
        title: 'كلّم المندوب',
      ),
    );

    testWidgets('older messages stay on the screen when new ones are read', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(420, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      var newest = [3, 4];
      final asked = <String?>[];
      final api = await conversation((before) {
        asked.add(before);
        return before == null
            ? {
                'items': [for (final n in newest) _message(n, 'رسالة رقم $n')],
                'nextBefore': newest.first,
              }
            : {
                'items': [
                  for (final n in [1, 2]) _message(n, 'رسالة رقم $n'),
                ],
              };
      });
      addTearDown(api.close);
      await tester.pumpWidget(screen(api));
      await tester.pumpAndSettle();
      expect(find.text('رسالة رقم 1'), findsNothing);
      await tester.tap(find.text('رسائل أقدم'));
      await tester.pumpAndSettle();
      expect(asked, [null, '3']);
      expect(find.text('رسالة رقم 1'), findsOneWidget);
      // The page of the next refresh starts one message later: a new one came.
      newest = [4, 5];
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(asked.length, greaterThan(2));
      for (final n in [1, 2, 3, 4, 5]) {
        expect(find.text('رسالة رقم $n'), findsOneWidget, reason: '$n');
      }
      expect(
        find.text('رسائل أقدم'),
        findsNothing,
        reason: 'the first message is already here',
      );
      // So many new ones that the page does not reach the old ones: it stands alone, and older ones can be asked for.
      newest = [8, 9];
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(find.text('رسالة رقم 5'), findsNothing);
      expect(find.text('رسالة رقم 9'), findsOneWidget);
      expect(find.text('رسائل أقدم'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('only the side that stopped the messages can bring them back', (
      tester,
    ) async {
      for (final (mine, back, said) in [
        (true, findsOneWidget, 'الرسايل متوقفة في المحادثة دي.'),
        (false, findsNothing, 'الطرف التاني وقّف الرسايل في المحادثة دي.'),
        // An older service does not say whose block it is.
        (null, findsOneWidget, 'الرسايل متوقفة في المحادثة دي.'),
      ]) {
        final api = await conversation(
          (_) => {
            'items': <Object>[],
            'closed': true,
            'blocked': true,
            'blockedByMe': ?mine,
          },
        );
        await tester.pumpWidget(screen(api));
        await tester.pumpAndSettle();
        expect(find.text(said), findsOneWidget, reason: '$mine');
        expect(find.text('رجّع الرسايل'), back, reason: '$mine');
        expect(find.byTooltip('خيارات المحادثة'), back, reason: '$mine');
        await tester.pumpWidget(const SizedBox());
        api.close();
      }
    });
  });

  testWidgets('in English the days, times and pictures hold no Arabic', (
    tester,
  ) async {
    useEnglish();
    final photo = {..._message(2, 'صورة', role: 'RIDER'), 'kind': 'PHOTO'};
    final api = await _signedIn('CUSTOMER', (request) {
      if (request.method == 'POST') return _json({'acknowledged': true});
      if (request.url.path.endsWith('/chats')) {
        return _json({
          'items': [
            {
              'orderId': 'cabcdef123456',
              'channel': 'rider',
              'kind': 'CUSTOMER_RIDER',
              'shopName': null,
              'closed': false,
              'isSandbox': false,
              'unread': 0,
              'last': photo,
            },
          ],
          'unreadTotal': 0,
        });
      }
      return _json({
        'items': [_message(1, 'on my way', role: 'RIDER')],
        'closed': false,
        'isSandbox': false,
        'unreadCount': 0,
        'nextBefore': null,
      });
    });
    addTearDown(api.close);
    await showEnglish(tester, ChatInboxScreen(api: api));
    expect(find.textContaining('12:02 PM'), findsOneWidget);
    expect(arabicLeft(tester), isEmpty);
    await showEnglish(
      tester,
      ChatScreen(
        api: api,
        orderId: 'order-1',
        channel: 'rider',
        title: 'Rider',
      ),
    );
    expect(find.text('12:01 PM'), findsOneWidget);
    expect(arabicLeft(tester), isEmpty);
    await tester.pumpWidget(const SizedBox());
  });
}
