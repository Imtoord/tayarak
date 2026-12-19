// Design v5 tour, part A (conversations, returns, ratings, invitations): each screen in Arabic and English, checked
// for direction, layout, tap targets and text contrast, and in Arabic again at twice the text size. Pictures with
// --dart-define=CAPTURE_DIR=<folder> (see tour.dart).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_return_screen.dart';
import 'package:tayarak_api/referral_screen.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/reviews_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'returns_test.dart' show options, page, row;
import 'tour.dart';

const _shop = 'مخبز وحلواني الأمانة الكبير';
const _product = 'عيش بلدي بالردة طازة من الفرن كل ساعة';

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json _line(
  int n,
  String body, {
  bool mine = false,
  bool staff = false,
  String peer = 'CUSTOMER',
}) => {
  'id': 's$n',
  'sequence': n,
  'body': body,
  'kind': 'TEXT',
  'mine': mine,
  'fromStaff': staff,
  'senderRole': staff
      ? 'SUPPORT'
      : mine
      ? 'RIDER'
      : peer,
  'createdAt': '2026-12-10T10:0$n:00.000Z',
  'createdAtCairo': '10/12/2026، 12:0$n م',
};

/// A customer's cases: one waiting, one answered by the shop with a note, one at the administration.
Json _case(
  String id,
  String state,
  List<(String, String?)> events,
  List<String> actions,
) => {
  ...row(state: state, actions: actions, version: events.length),
  'id': id,
  'origin': 'AFTER_DELIVERY',
  'reason': 'MISSING_ITEM',
  'branchAddress': null,
  'events': [
    for (final (index, (kind, note)) in events.indexed)
      {
        'version': index + 1,
        'kind': kind,
        'state': index == events.length - 1 ? state : 'AWAITING_MERCHANT',
        'reason': kind == 'MERCHANT_REFUSED' ? 'CLAIM_NOT_SUPPORTED' : null,
        'note': note,
        'byMe': kind == 'OPENED' || kind.startsWith('CUSTOMER_'),
        'occurredAtCairo': '2026-12-02 18:0$index',
      },
  ],
};

Future<http.Response> _answer(http.Request request) async {
  final path = request.url.path;
  if (path.endsWith('/chats')) {
    return _json({
      'items': [
        {
          'orderId': 'order-1',
          'channel': 'rider',
          'kind': 'CUSTOMER_RIDER',
          'shopName': null,
          'closed': false,
          'isSandbox': false,
          'unread': 12,
          'last': _line(
            1,
            'أنا عند البوابة الرئيسية، العمارة اللي جنب الصيدلية',
          ),
        },
        {
          'orderId': 'order-1',
          'channel': 'vo1',
          'kind': 'CUSTOMER_SHOP',
          'shopName': _shop,
          'closed': true,
          'isSandbox': false,
          'unread': 0,
          'last': {..._line(2, 'تمام، شكرًا'), 'mine': true},
        },
      ],
      'unreadTotal': 12,
    });
  }
  if (path.contains('/chat/')) {
    final closed = path.endsWith('/chat/closed-1');
    return _json({
      'items': [
        _line(1, 'لو سمحت العمارة اللي جنب الصيدلية، الدور التالت'),
        _line(2, 'تمام، استلمت الطلب وجاي في الطريق', mine: true),
        _line(3, 'ممكن ترن عليّ لما توصل؟'),
        _line(4, 'حاضر', mine: true),
        _line(5, 'معاكم دعم طيارك: العميل غيّر رقم الشقة', staff: true),
      ],
      'kind': 'CUSTOMER_RIDER',
      'isSandbox': false,
      'closed': closed,
      'blocked': closed,
      'held': false,
      'moderated': false,
      'staffCanRead': true,
      'unreadCount': 0,
      'peerReadSequence': 2,
      'nextBefore': null,
    });
  }
  if (path.endsWith('return-cases')) {
    return _json(
      page([
        _case(
          'case-1',
          'AWAITING_MERCHANT',
          [('OPENED', null)],
          ['CUSTOMER_WITHDREW'],
        ),
        _case(
          'case-2',
          'REFUSED',
          [
            ('OPENED', 'جالي طاجن واحد بس والتاني مجاش'),
            ('MERCHANT_REFUSED', 'الطلب خرج كامل من الفرع ومعاه صورة'),
          ],
          ['CUSTOMER_DISPUTED', 'CUSTOMER_WITHDREW'],
        ),
        _case('case-3', 'DISPUTED', [
          ('OPENED', null),
          ('MERCHANT_REFUSED', null),
          ('CUSTOMER_DISPUTED', 'المنتج مكنش في الشنطة'),
        ], []),
      ]),
    );
  }
  if (path.endsWith('/return-options')) return _json(options);
  if (path.endsWith('/returns')) {
    return _json({
      'orderId': 'order-1',
      'windowHours': 48,
      'feeRefund': {'entryId': 'fee-1', 'amountPiasters': 1500, 'answer': null},
      'shops': [
        {
          'vendorOrderId': 'v1',
          'shop': _shop,
          'hold': null,
          'items': [
            {
              'orderItemId': 'i1',
              'name': _product,
              'unitPricePiasters': 1234567,
              'returnableQty': 2,
            },
            {
              'orderItemId': 'i2',
              'name': 'لبن',
              'unitPricePiasters': 3500,
              'returnableQty': 1,
            },
          ],
        },
        {
          'vendorOrderId': 'v2',
          'shop': 'صيدلية',
          'hold': 'NOT_RETURNABLE',
          'items': [],
        },
      ],
      'cases': [
        {
          'id': 'c1',
          'shop': 'بقالة النور',
          'state': 'RECEIVED',
          'goodsPiasters': 1234567,
          'refundState': 'AWAITING_CUSTOMER',
          'refund': {'entryId': 'e1', 'amountPiasters': 1234567},
          'photos': <Object>[],
        },
      ],
    });
  }
  if (path.endsWith('/reviews')) {
    return _json({
      'orderId': 'order-1',
      'open': true,
      'items': [
        {
          'kind': 'SHOP',
          'subjectId': 'b1',
          'name': _shop,
          'review': null,
          'canReview': true,
        },
        {
          'kind': 'RIDER',
          'subjectId': 'r1',
          'name': 'المندوب',
          'review': {
            'rating': 4,
            'comment': 'وصل في ميعاده',
            'version': 0,
            'edited': false,
          },
          'canReview': true,
        },
      ],
    });
  }
  if (path.endsWith('customer/referral')) {
    return _json({
      'code': 'ABCD2345XY',
      'referredCount': 0,
      'rewardedCount': 0,
      'hasReferrer': true,
      'canAttach': false,
      'rewardsEnabled': false,
      'realOrdersEnabled': true,
      'credits': [
        for (final (index, state) in [
          'AVAILABLE',
          'USED',
          'EXPIRED',
          'REVOKED',
        ].indexed)
          {
            'id': 'cr$index',
            'code': 'RF-ABCDEFGHJKM$index',
            'amountPiasters': 2000,
            'minGoodsPiasters': index.isEven ? 10000 : 0,
            'expiresAt': '2027-01-05T10:00:00.000Z',
            'reason': index.isEven ? 'YOU_INVITED' : 'YOU_JOINED',
            'state': state,
          },
      ],
    });
  }
  return _json({'message': 'not in this tour: $path'}, 404);
}

Future<TayarakApi> _signedIn(String role) async {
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
      if (path.endsWith('/me')) {
        return _json({'id': 'me', 'displayName': 'تجريبي', 'role': role});
      }
      return _answer(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

/// Taps the first match of [finder], after scrolling down to it when the list has not built it yet (at twice the
/// text size, or with the test font, things are further down).
Future<void> _tap(WidgetTester t, Finder finder) async {
  for (var tries = 0; finder.evaluate().isEmpty && tries < 40; tries++) {
    await t.drag(find.byType(Scrollable).first, const Offset(0, -200));
    await t.pump();
  }
  await t.ensureVisible(finder.first);
  await t.pumpAndSettle();
  await t.tap(finder.first);
  await t.pumpAndSettle();
}

/// A screen of the tour: who looks at it, how it is built, and what is tapped before it is checked.
typedef _Stop = (
  String role,
  Widget Function(TayarakApi api) build,
  Future<void> Function(WidgetTester t)? prepare,
);

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);
  final screens = <String, _Stop>{
    'chat-quick-replies': (
      'RIDER',
      (api) => ChatScreen(
        api: api,
        orderId: 'order-1',
        channel: 'rider',
        title: tr('كلّم العميل'),
        quickReplies: [tr('أنا في الطريق'), tr('أنا قدام الباب')],
      ),
      null,
    ),
    'chat-stopped': (
      'CUSTOMER',
      (api) => ChatScreen(
        api: api,
        orderId: 'closed-1',
        channel: 'rider',
        title: tr('كلّم المندوب'),
      ),
      null,
    ),
    'chat-inbox': ('CUSTOMER', (api) => ChatInboxScreen(api: api), null),
    'returns-customer': ('CUSTOMER', (api) => ReturnsScreen(api: api), null),
    'return-request': (
      'CUSTOMER',
      (api) => ReturnRequestScreen(api: api, orderId: 'order-1'),
      (t) async {
        await _tap(t, find.byType(TayarakSelect<ReturnableBranch>));
        await _tap(t, find.text('فرع تجريبي').last);
        await _tap(t, find.byType(Checkbox));
        await _tap(t, find.byType(ChoicePill));
      },
    ),
    'review-order': (
      'CUSTOMER',
      (api) => ReviewOrderScreen(api: api, orderId: 'order-1'),
      (t) async => _tap(t, find.bySemanticsLabel(RegExp('^5 '))),
    ),
    'live-return-form': (
      'CUSTOMER',
      (api) => LiveReturnScreen(api: api, orderId: 'order-1'),
      (t) async {
        await _tap(t, find.byType(RadioListTile<String>));
        await _tap(t, find.byTooltip(tr('أكتر')));
        await _tap(t, find.byType(ChoicePill));
      },
    ),
    'referral-plain': ('CUSTOMER', (api) => ReferralScreen(api: api), null),
    'credits-states': ('CUSTOMER', (api) => CreditsScreen(api: api), null),
  };
  for (final MapEntry(key: name, value: (role, build, prepare))
      in screens.entries) {
    for (final (language, scale) in [
      (AppLanguage.ar, 1.0),
      (AppLanguage.en, 1.0),
      (AppLanguage.ar, 2.0),
    ]) {
      final id =
          'v5a-$name-${language.name}${scale == 1 ? '' : '-x${scale.toInt()}'}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        final api = await _signedIn(role);
        // Texts a screen is given (a title, replies) are written in the language of the run, as the app does.
        appLanguage.value = language;
        await t.pumpWidget(
          tourApp(build(api), language: language, scale: scale),
        );
        await t.pumpAndSettle();
        expect(t.takeException(), isNull, reason: '$id: first layout');
        if (prepare != null) await prepare(t);
        await checkScreen(t, id);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }
  }
}
