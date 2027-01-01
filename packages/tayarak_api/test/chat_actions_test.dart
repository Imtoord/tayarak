import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/message_text.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

/// What can be done with a message: copy, share, call the number in it, answer it, react to it (owner, 29 December 2026).
const _said = 'لما توصل رن على 01012345678 لو سمحت';

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json _row(
  String id,
  int sequence,
  String body, {
  bool mine = false,
  String kind = 'TEXT',
  bool old = false,
  Object? replyTo,
}) => {
  'id': id,
  'sequence': sequence,
  'body': body,
  'kind': kind,
  'mine': mine,
  'senderRole': mine ? 'RIDER' : 'CUSTOMER',
  'createdAtCairo': '10/12/2026، 12:0$sequence م',
  if (!old) 'reactions': <Object>[],
  if (!old) 'replyTo': replyTo,
};

Future<TayarakApi> _signedIn(
  List<http.Request> posts,
  List<Json> rows, {
  bool closed = false,
  http.Response? Function(http.Request)? answer,
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('login')) {
        return _json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('me')) {
        return _json({'id': 's', 'role': 'RIDER', 'displayName': 'تجريبي'});
      }
      if (request.method == 'POST') {
        posts.add(request);
        final given = answer?.call(request);
        if (given != null) return given;
        if (path.endsWith('/reactions')) {
          final body = jsonDecode(request.body) as Map;
          final reactions = [
            if (body['emoji'] != null)
              {'emoji': body['emoji'], 'count': 2, 'mine': true},
          ];
          // The next refresh brings the same.
          rows.firstWhere(
            (row) => row['id'] == body['messageId'],
          )['reactions'] = reactions;
          return _json({
            'messageId': body['messageId'],
            'reactions': reactions,
          }, 201);
        }
        return _json({'id': 'new', 'sequence': 9}, 201);
      }
      return _json({
        'items': rows,
        'isSandbox': false,
        'closed': closed,
        'unreadCount': 0,
        'peerReadSequence': 0,
        'nextBefore': null,
      });
    }),
  );
  await api.login(
    '+10000000000',
    'synthetic password only',
    requiredRole: 'RIDER',
  );
  return api;
}

Future<void> _open(WidgetTester tester, TayarakApi api) async {
  addTearDown(api.close);
  await tester.pumpWidget(
    MaterialApp(
      theme: tayarakTheme(),
      home: Directionality(
        textDirection: TextDirection.rtl,
        child: ChatScreen(
          api: api,
          orderId: 'order',
          channel: 'rider',
          title: 'كلّم العميل',
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

/// A line of the message's menu. The number in the message itself reads «اتصل بـ …» too, to a screen reader.
Finder _choice(String words) => find.descendant(
  of: find.byType(ListTile),
  matching: find.textContaining(words),
);

Future<void> _menu(WidgetTester tester, String id) async {
  // What was copied before is said for a moment over the newest message.
  await tester.pump(const Duration(seconds: 2));
  await tester.pumpAndSettle();
  // The edge under the words, so a number inside them is not what is pressed.
  final bubble = find.descendant(
    of: find.byKey(ValueKey('message-$id')),
    matching: find.byType(InkWell),
  );
  await tester.tapAt(tester.getBottomLeft(bubble) + const Offset(24, -3));
  await tester.pumpAndSettle();
}

void main() {
  test(
    'a phone number is found however it is written, and nothing else is',
    () {
      List<String> dials(String words) => [
        for (final phone in phonesIn(words)) phone.dial,
      ];
      expect(dials(_said), ['01012345678']);
      expect(dials('٠١٠١٢٣٤٥٦٧٨'), ['01012345678']);
      expect(dials('010 1234 5678 أو 0111-234-5678'), [
        '01012345678',
        '01112345678',
      ]);
      expect(dials('01012345678 01298765432'), ['01012345678', '01298765432']);
      expect(dials('+20 101 234 5678'), ['+201012345678']);
      expect(dials('+20 010 1234 5678'), ['+201012345678']);
      expect(dials('00201012345678'), ['+201012345678']);
      expect(dials('201012345678'), ['+201012345678']);
      expect(dials('الأرضي 0882345678'), ['0882345678']);
      expect(dials('+966501234567.'), ['+966501234567']);
      for (final words in [
        'هات 15 كيلو بـ 250 جنيه',
        '10/12/2026',
        '4111111111111111',
        '29801011234567',
        '010123456789',
        '0101234567',
      ]) {
        expect(dials(words), isEmpty, reason: words);
      }
      final phone = phonesIn(_said).single;
      expect(_said.substring(phone.start, phone.end), '01012345678');
    },
  );

  test('a number that is only read keeps its order and its line', () {
    expect(
      readablePhones('رن على 010 1234 5678 بس'),
      'رن على \u2066010\u00A01234\u00A05678\u2069 بس',
    );
    expect(readablePhones('تمام'), 'تمام');
  });

  testWidgets('copy, copy the number, call and share', (tester) async {
    final copied = <String>[], dialed = <String>[], shared = <Object?>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copied.add((call.arguments as Map)['text'] as String);
      }
      return null;
    });
    const launcher = MethodChannel('plugins.flutter.io/url_launcher');
    messenger.setMockMethodCallHandler(launcher, (call) async {
      if (call.method == 'launch') {
        dialed.add((call.arguments as Map)['url'] as String);
      }
      return true;
    });
    const share = MethodChannel('tayarak/share');
    messenger.setMockMethodCallHandler(share, (call) async {
      shared.add(call.arguments);
      return null;
    });
    addTearDown(() {
      messenger.setMockMethodCallHandler(SystemChannels.platform, null);
      messenger.setMockMethodCallHandler(launcher, null);
      messenger.setMockMethodCallHandler(share, null);
    });
    await _open(tester, await _signedIn([], [_row('one', 1, _said)]));

    await _menu(tester, 'one');
    await tester.tap(find.text('انسخ الرسالة'));
    await tester.pumpAndSettle();
    expect(copied, [_said]);
    expect(find.text('الرسالة اتنسخت.'), findsOneWidget);

    await _menu(tester, 'one');
    await tester.tap(_choice('انسخ الرقم'));
    await tester.pumpAndSettle();
    expect(copied.last, '01012345678');

    await _menu(tester, 'one');
    await tester.tap(_choice('اتصل بـ'));
    await tester.pumpAndSettle();
    expect(dialed, ['tel:01012345678']);

    await _menu(tester, 'one');
    await tester.tap(find.text('شارك الرسالة'));
    await tester.pumpAndSettle();
    expect(shared, [_said]);

    // A tap on the number itself opens the dialer at once.
    await tester.tapOnText(find.textRange.ofSubstring('01012345678'));
    await tester.pumpAndSettle();
    expect(dialed, ['tel:01012345678', 'tel:01012345678']);
    expect(find.text('انسخ الرسالة'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'an answer names its message, survives an unknown result, and can be put away',
    (tester) async {
      final posts = <http.Request>[];
      var lost = true;
      final api = await _signedIn(
        posts,
        [
          _row('one', 1, 'فين الطلب؟'),
          _row(
            'two',
            2,
            'في الطريق',
            mine: true,
            replyTo: {
              'id': 'one',
              'senderRole': 'CUSTOMER',
              'body': 'السؤال اللي قبله',
              'kind': 'TEXT',
              'mine': false,
              'fromStaff': false,
            },
          ),
        ],
        answer: (_) {
          if (!lost) return null;
          lost = false;
          return _json({}, 500);
        },
      );
      await _open(tester, api);
      expect(find.text('السؤال اللي قبله'), findsOneWidget);

      await _menu(tester, 'one');
      await tester.tap(find.text('رد على الرسالة'));
      await tester.pumpAndSettle();
      expect(find.text('فين الطلب؟'), findsNWidgets(2));
      await tester.tap(find.byTooltip('إلغاء الرد'));
      await tester.pumpAndSettle();
      expect(find.text('فين الطلب؟'), findsOneWidget);

      await _menu(tester, 'one');
      await tester.tap(find.text('رد على الرسالة'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'خمس دقايق');
      await tester.pump();
      await tester.tap(find.byTooltip('إرسال'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('ابعت نفس الرسالة تاني'));
      await tester.pumpAndSettle();
      expect(posts.map((r) => jsonDecode(r.body)), [
        {'text': 'خمس دقايق', 'replyTo': 'one'},
        {'text': 'خمس دقايق', 'replyTo': 'one'},
      ]);
      expect(
        posts.map((r) => r.headers['Idempotency-Key']).toSet(),
        hasLength(1),
      );
      expect(
        find.byTooltip('إلغاء الرد'),
        findsNothing,
        reason: 'sent, so the next message answers nothing',
      );
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('a reaction shows at once; the same one again takes it back', (
    tester,
  ) async {
    final posts = <http.Request>[];
    await _open(
      tester,
      await _signedIn(posts, [_row('one', 1, 'شكرًا', mine: true)]),
    );
    await _menu(tester, 'one');
    expect(
      find.text('الإبلاغ عن الرسالة'),
      findsNothing,
      reason: 'nobody reports their own message',
    );
    await tester.tap(find.text('❤️'));
    await tester.pumpAndSettle();
    expect(find.text('❤️ 2'), findsOneWidget);
    await _menu(tester, 'one');
    await tester.tap(find.text('❤️'));
    await tester.pumpAndSettle();
    expect(find.text('❤️ 2'), findsNothing);
    expect(posts.map((r) => jsonDecode(r.body)), [
      {'messageId': 'one', 'emoji': '❤️'},
      {'messageId': 'one', 'emoji': null},
    ]);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'a closed conversation, or an older service, still copies; it neither answers nor reacts',
    (tester) async {
      for (final (closed, old) in [(true, false), (false, true)]) {
        await _open(
          tester,
          await _signedIn([], [
            _row('one', 1, 'تمام', old: old),
          ], closed: closed),
        );
        await _menu(tester, 'one');
        expect(find.text('انسخ الرسالة'), findsOneWidget);
        expect(find.text('الإبلاغ عن الرسالة'), findsOneWidget);
        expect(find.text('رد على الرسالة'), findsNothing);
        expect(find.text('👍'), findsNothing);
        await tester.pumpWidget(const SizedBox());
      }
    },
  );

  testWidgets(
    'on a small phone with large text the menu and an answered message fit',
    (tester) async {
      tester.view.physicalSize = const Size(640, 1136);
      tester.view.devicePixelRatio = 2;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await _open(
        tester,
        await _signedIn([], [
          _row(
            'one',
            1,
            '$_said ولو مردتش جرب +20 111 234 5678',
            replyTo: {
              'id': 'zero',
              'senderRole': 'RIDER',
              'body': 'رسالة طويلة ' * 12,
              'kind': 'TEXT',
              'mine': true,
              'fromStaff': false,
            },
          ),
        ]),
      );
      expect(tester.takeException(), isNull);
      await _menu(tester, 'one');
      expect(tester.takeException(), isNull);
      expect(_choice('اتصل بـ'), findsNWidgets(2));
      await tester.tap(find.text('رد على الرسالة'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
