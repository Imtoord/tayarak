import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/tayarak_api.dart';

// Customer ↔ pharmacy conversation without an order (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md).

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
      if (request.url.path.endsWith('auth/me')) {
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

Json _pharmacies({bool open = true, String? conversation}) => {
  'open': open,
  'retentionDays': 30,
  'items': open
      ? [
          {
            'branchId': 'b1',
            'pharmacyName': 'صيدلية تجريبية',
            'branchLabel': 'فرع المعادي',
            'addressText': 'عنوان تجريبي',
            'conversationId': conversation,
            'unread': 0,
          },
        ]
      : [],
};

Json _history(List<Json> items) => {
  'items': items,
  'kind': 'PHARMACY',
  'closed': false,
  'held': false,
  'blocked': false,
  'moderated': false,
  'isSandbox': false,
  'staffCanRead': false,
  'unreadCount': 0,
  'peerReadSequence': 0,
  'nextBefore': null,
  'retentionDays': 30,
};

void main() {
  testWidgets(
    'the customer opens a pharmacy conversation from the list; the screen says it is not a medicine order',
    (tester) async {
      final calls = <String>[];
      final sent = <String>[];
      final api = await _signedIn('CUSTOMER', (request) {
        calls.add('${request.method} ${request.url.path}');
        if (request.url.path.endsWith('pharmacy-chats/pharmacies')) {
          expect(request.url.queryParameters['regionId'], 'r1');
          return _json(_pharmacies());
        }
        if (request.method == 'POST' &&
            request.url.path.endsWith('api/pharmacy-chats')) {
          expect(jsonDecode(request.body), {'branchId': 'b1'});
          return _json({'id': 'c1', 'created': true}, 201);
        }
        if (request.method == 'POST' &&
            request.url.path.endsWith('pharmacy-chats/c1/chat')) {
          sent.add(jsonDecode(request.body)['text'] as String);
          return _json({'id': 'm1', 'sequence': 1}, 201);
        }
        expect(request.url.path, endsWith('pharmacy-chats/c1/chat'));
        return _json(_history([]));
      });
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          home: PharmacyListScreen(api: api, regionId: 'r1'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('صيدلية تجريبية'), findsOneWidget);
      expect(find.textContaining('ومش طلب دوا'), findsWidgets);
      await tester.tap(find.text('كلّم الصيدلية'));
      await tester.pumpAndSettle();
      expect(calls, contains('POST /api/pharmacy-chats'));
      // The chat screen: the pharmacy on the other side, its name alone in the title and its branch in the line under
      // it, the pharmacy note, and questions as ready replies.
      expect(find.text('الصيدلية'), findsWidgets);
      expect(find.text('صيدلية تجريبية'), findsOneWidget);
      expect(find.text('فرع المعادي • سؤال من غير طلب'), findsOneWidget);
      expect(
        find.textContaining('المحادثة دي للأسئلة بس، ومش طلب دوا'),
        findsOneWidget,
      );
      expect(find.textContaining('بتتمسح بعد 30 يوم'), findsOneWidget);
      expect(find.textContaining('متبعتش بيانات طبية'), findsNothing);
      await tester.tap(find.text('الدوا ده متوفر عندكم؟'));
      await tester.pumpAndSettle();
      expect(sent, ['الدوا ده متوفر عندكم؟']);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'where staff did not open it, the list says so and offers nothing',
    (tester) async {
      final api = await _signedIn(
        'CUSTOMER',
        (request) => _json(_pharmacies(open: false)),
      );
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          home: PharmacyListScreen(api: api, regionId: 'r1'),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('محادثة الصيدليات لسه مش متاحة في منطقتك'),
        findsOneWidget,
      );
      expect(find.text('كلّم الصيدلية'), findsNothing);
    },
  );

  testWidgets('«محادثاتي» lists a pharmacy conversation by the pharmacy name', (
    tester,
  ) async {
    final api = await _signedIn('CUSTOMER', (request) {
      if (request.url.path.endsWith('api/chats')) {
        return _json({
          'items': [
            {
              'orderId': 'c1',
              'channel': 'pharmacy',
              'kind': 'PHARMACY',
              'shopName': 'صيدلية تجريبية',
              'closed': false,
              'isSandbox': false,
              'unread': 1,
              'last': {
                'id': 'm1',
                'sequence': 1,
                'body': 'أيوه متوفر',
                'kind': 'TEXT',
                'mine': false,
                'fromStaff': false,
                'senderRole': 'MERCHANT',
                'createdAt': '2026-12-17T10:00:00.000Z',
                'createdAtCairo': '17/12/2026، 12:00 م',
              },
            },
          ],
          'unreadTotal': 1,
        });
      }
      return _json(_history([]));
    });
    addTearDown(api.close);
    await tester.pumpWidget(MaterialApp(home: ChatInboxScreen(api: api)));
    await tester.pumpAndSettle();
    // The name, and the small chip beside it that says what it is.
    expect(find.text('صيدلية تجريبية'), findsOneWidget);
    expect(find.text('صيدلية'), findsOneWidget);
    expect(find.byIcon(Icons.local_pharmacy_outlined), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  test('a pharmacy push opens its conversation', () {
    final target = PushTarget.from({
      'pharmacyChatId': 'c1',
      'kind': 'PHARMACY_CHAT_MESSAGE',
      'noticeId': 'n1',
      'channel': 'pharmacy',
    })!;
    expect(
      [target.id, target.channel, target.isChat],
      ['c1', pharmacyChatChannel, true],
    );
  });
}
