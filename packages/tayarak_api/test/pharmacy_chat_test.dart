import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/photo.dart';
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
      // Not on the list; the conversation says it.
      expect(find.textContaining('ومش طلب دوا'), findsNothing);
      await tester.tap(find.text('كلّم الصيدلية'));
      await tester.pumpAndSettle();
      expect(calls, contains('POST /api/pharmacy-chats'));
      // The chat screen: the pharmacy on the other side, its name alone in the title and its branch alone under it, the
      // pharmacy note, and questions as ready replies.
      expect(find.text('الصيدلية'), findsWidgets);
      expect(find.text('صيدلية تجريبية'), findsOneWidget);
      expect(find.text('فرع المعادي'), findsOneWidget);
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

  Json place(
    String id,
    String name, {
    String address = '',
    int? meters,
    bool open = true,
    String? conversation,
    int rated = 0,
  }) => {
    'branchId': id,
    'pharmacyName': name,
    'branchLabel': '',
    'addressText': address,
    'conversationId': conversation,
    'unread': 0,
    'rating': {'average': rated == 0 ? null : 4.8, 'count': rated},
    'openNow': open,
    'nextOpensAt': open ? null : '2099-01-01T07:00:00.000Z',
    'nextClosesAt': null,
    'distanceMeters': meters,
  };
  Future<TayarakApi> showList(
    WidgetTester tester,
    List<Json> items, {
    http.Response Function(http.Request)? other,
  }) async {
    tester.view
      ..physicalSize = const Size(412, 1600)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = await _signedIn(
      'CUSTOMER',
      (request) => request.url.path.endsWith('pharmacies')
          ? _json({'open': true, 'retentionDays': 30, 'items': items})
          : other!(request),
    );
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        home: PharmacyListScreen(api: api, regionId: 'r1', area: 'ديروط'),
      ),
    );
    await tester.pumpAndSettle();
    return api;
  }

  testWidgets(
    'the nearest come first; the pills and the search narrow the list, and a shut pharmacy offers no new conversation',
    (tester) async {
      await showList(tester, [
        place(
          'b1',
          'صيدلية الشفاء',
          address: 'شارع الجمهورية',
          meters: 1200,
          rated: 96,
        ),
        place('b2', 'صيدلية أحمد', address: 'شارع البحر', meters: 2400),
        place('b3', 'صيدلية الحياة', meters: 3100, open: false),
      ]);
      double top(String name) =>
          tester.getTopLeft(find.textContaining(name)).dy;
      expect(find.textContaining('3 صيدليات في'), findsOneWidget);
      expect(find.text('مرتّبة بالأقرب'), findsOneWidget);
      expect(find.text('1.2 كم'), findsOneWidget);
      // A rating shows only where somebody rated.
      expect(find.text('(96)'), findsOneWidget);
      expect(find.text('(0)'), findsNothing);
      expect(top('الشفاء') < top('أحمد'), isTrue);
      // The shut one says when it opens, and has no buttons.
      expect(find.textContaining('يفتح '), findsOneWidget);
      expect(find.text('كلّم الصيدلية'), findsNWidgets(2));
      expect(find.text('روشتة'), findsNWidgets(2));

      await tester.tap(find.text('مفتوح دلوقتي').first);
      await tester.pumpAndSettle();
      expect(find.textContaining('الحياة'), findsNothing);
      await tester.tap(find.text('الكل'));
      await tester.pumpAndSettle();
      expect(find.text('مرتّبة بالاسم'), findsOneWidget);
      expect(top('أحمد') < top('الشفاء'), isTrue);

      // «احمد» finds «أحمد», and a street finds its pharmacy.
      final search = find.byKey(const Key('pharmacy-search'));
      await tester.enterText(search, 'احمد');
      await tester.pumpAndSettle();
      expect(find.textContaining('الشفاء'), findsNothing);
      expect(find.textContaining('صيدلية أحمد'), findsOneWidget);
      await tester.enterText(search, 'الجمهوريه');
      await tester.pumpAndSettle();
      expect(find.textContaining('الشفاء'), findsOneWidget);
      await tester.enterText(search, 'مفيش زيها');
      await tester.pumpAndSettle();
      expect(find.text('مفيش صيدلية بالبحث ده'), findsOneWidget);
    },
  );

  testWidgets(
    'without a saved address there is no nearest; a shut pharmacy keeps the conversation that began',
    (tester) async {
      await showList(tester, [
        place('b1', 'صيدلية الشفاء', open: false, conversation: 'c1'),
      ]);
      expect(find.text('الأقرب ليّا'), findsNothing);
      expect(find.textContaining('عنوان محفوظ'), findsOneWidget);
      expect(find.text('كمّل المحادثة'), findsOneWidget);
      expect(find.text('روشتة'), findsNothing);
    },
  );

  testWidgets('«روشتة» opens the conversation and asks for the photo once', (
    tester,
  ) async {
    var asked = 0;
    final before = Photos.choose;
    Photos.choose = (_) async {
      asked++;
      return null; // changed their mind
    };
    addTearDown(() => Photos.choose = before);
    await showList(
      tester,
      [place('b1', 'صيدلية الشفاء', meters: 1200)],
      other: (request) =>
          request.method == 'POST' &&
              request.url.path.endsWith('api/pharmacy-chats')
          ? _json({'id': 'c1', 'created': true}, 201)
          : _json(_history([])),
    );
    await tester.tap(find.text('روشتة'));
    await tester.pumpAndSettle();
    expect(find.byType(ChatScreen), findsOneWidget);
    expect(asked, 1);
    await tester.pump(const Duration(seconds: 6));
    expect(asked, 1);
    await tester.pumpWidget(const SizedBox());
  });

  test('the opening line follows Cairo\'s clock', () {
    PharmacyBranch at(bool? open, {String? opens, String? closes}) =>
        PharmacyBranch.fromJson({
          'branchId': 'b1',
          'pharmacyName': 'صيدلية',
          'openNow': open,
          'nextOpensAt': opens,
          'nextClosesAt': closes,
        });
    // 31 December 2026, 9:00 in the evening in Cairo (UTC+2).
    final now = DateTime.utc(2026, 12, 31, 19);
    expect(at(true, closes: '2026-12-31T21:00:00Z').hoursLine(now), 'لحد 11 م');
    expect(at(true, closes: '2027-01-05T21:00:00Z').hoursLine(now), isNull);
    expect(at(true).hoursLine(now), isNull);
    expect(
      at(false, opens: '2026-12-31T20:30:00Z').hoursLine(now),
      'يفتح 10:30 م',
    );
    expect(
      at(false, opens: '2027-01-01T07:00:00Z').hoursLine(now),
      'يفتح بكرة 9 ص',
    );
    expect(
      at(false, opens: '2027-01-02T07:00:00Z').hoursLine(now),
      'يفتح السبت 9 ص',
    );
    expect(at(false).hoursLine(now), isNull);
    expect(at(null).hoursLine(now), isNull);
  });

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
