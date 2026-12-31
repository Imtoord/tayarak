// Screen tour for sign-in, the sign-up steps, account data, notifications, help and the pharmacies list in the
// design-v5 look (docs/design/v5: customer screens 10, 11, 24, 35, 40, 41; Rider screens 16, 17, 32–34, 36): each in
// Arabic and English, checked for direction, layout, tap targets and text contrast, and once more at twice the text
// size for overflow. Synthetic data only. Pictures with --dart-define=CAPTURE_DIR=<folder>.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/account_screens.dart';
import 'package:tayarak_api/email_account_screen.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/pharmacy_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'tour.dart';

http.Response _json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Json _ticket(String id, String status, {bool unread = false, String? order}) =>
    {
      'id': id,
      'code': 'TCK00$id',
      'topic': order == null ? 'ACCOUNT' : 'LATE',
      'status': status,
      'version': 3,
      'orderCode': order,
      'preview': 'الطلب اتأخر عن الميعاد اللي اتقال لي بكتير',
      'lastMessageAt': '2026-12-17T13:05:00.000Z',
      'unread': unread,
    };

Json _notice(String id, String type, String title, {bool read = true}) => {
  'id': id,
  'kind': type == 'CHAT' ? 'CHAT_MESSAGE' : 'LIVE_ON_THE_WAY',
  'resourceType': type,
  'isSandbox': false,
  'title': title,
  'orderId': 'order-$id',
  'channel': 'rider',
  'read': read,
  'createdAt': '2026-12-17T13:0$id:00.000Z',
};

Future<TayarakApi> _api({
  bool signedIn = true,
  String role = 'CUSTOMER',
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      final path = request.url.path.replaceFirst('/api/', '');
      if (path.endsWith('login')) {
        return _json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('auth/me')) {
        return _json({'id': 'me', 'displayName': 'أحمد محمود', 'role': role});
      }
      if (path == 'auth/account') {
        return _json({
          'phone': '+201012345678',
          'displayName': 'أحمد محمود عبد الرحمن السيد',
          'role': role,
          'sessions': [
            {'id': 's1'},
            {'id': 's2'},
          ],
        });
      }
      if (path.endsWith('/code')) {
        return _json({
          'challengeId': 'c1',
          'expiresAt': '2099-01-01T00:00:00Z',
          'resendAt': DateTime.now()
              .toUtc()
              .add(const Duration(seconds: 42))
              .toIso8601String(),
        });
      }
      if (path == 'auth/email/verify') return _json({'ticket': 't' * 43});
      if (path == 'auth/google/options') {
        return _json({'enabled': true, 'clientId': 'synthetic-client'});
      }
      if (path == 'auth/rider/sign-up/options') {
        return _json({
          'enabled': true,
          'regions': [
            {
              'id': 'r1',
              'name': 'ديروط',
              'vehicles': ['MOTORCYCLE'],
            },
          ],
        });
      }
      if (path == 'notifications') {
        return _json({
          'items': [
            _notice('1', 'ORDER', 'المندوب في الطريق ليك', read: false),
            _notice('2', 'CHAT', 'عندك تحديث في محادثة طلب', read: false),
            _notice('3', 'ORDER', 'المحل وافق على طلبك'),
            _notice('4', 'UNKNOWN', 'تحديث من نوع لسه التطبيق مايعرفوش'),
          ],
          'nextBefore': 'older',
          'unreadOnPage': 2,
        });
      }
      if (path == 'support/tickets') {
        return _json({
          'items': [
            _ticket('1', 'WAITING', unread: true, order: 'TTE88Y'),
            _ticket('2', 'OPEN'),
            _ticket('3', 'RESOLVED'),
          ],
          'nextBefore': null,
        });
      }
      if (path.startsWith('support/tickets/')) {
        return _json({
          ..._ticket('1', 'WAITING', order: 'TTE88Y'),
          'messages': [
            {
              'id': 'm1',
              'body': 'الطلب اتأخر عن الميعاد اللي اتقال لي بكتير',
              'fromStaff': false,
              'createdAt': '2026-12-17T13:00:00.000Z',
            },
            {
              'id': 'm2',
              'body': 'بنراجع مع المحل وهنرد عليك حالاً.',
              'fromStaff': true,
              'createdAt': '2026-12-17T13:05:00.000Z',
            },
          ],
        });
      }
      if (path == 'regions') {
        return _json([
          {'id': 'r1', 'name': 'ديروط'},
          {'id': 'r2', 'name': 'أسيوط'},
        ]);
      }
      if (path == 'pharmacy-chats/pharmacies') {
        return _json({
          'open': true,
          'retentionDays': 30,
          'items': [
            {
              'branchId': 'b1',
              'pharmacyName': 'صيدلية الشفاء',
              'branchLabel': 'فرع شارع الجمهورية',
              'addressText': 'شارع الجمهورية، جنب المدرسة القديمة',
              'conversationId': 'c1',
              'unread': 2,
              'rating': {'average': 4.8, 'count': 96},
              'openNow': true,
              'nextClosesAt': _soon(5),
              'distanceMeters': 1200,
            },
            {
              'branchId': 'b2',
              'pharmacyName': 'صيدلية النيل',
              'branchLabel': 'فرع الكورنيش',
              'addressText': 'شارع البحر',
              'rating': {'average': 4.6, 'count': 41},
              'openNow': true,
              'nextClosesAt': _soon(4),
              'distanceMeters': 2400,
            },
            {
              'branchId': 'b3',
              'pharmacyName': 'صيدلية الحياة',
              'branchLabel': 'فرع الميدان',
              'addressText': 'ميدان المحطة',
              'rating': {'average': 4.5, 'count': 28},
              'openNow': false,
              'nextOpensAt': _soon(12),
              'distanceMeters': 3100,
            },
          ],
        });
      }
      return _json({}, 404);
    }),
  );
  if (signedIn) {
    await api.login('+10000000000', 'synthetic password', requiredRole: role);
  }
  return api;
}

Future<void> _sendCode(WidgetTester t) async {
  await t.enterText(find.byKey(const ValueKey('email')), 'ahmed@example.com');
  await t.tap(find.text(tr('إرسال الكود')));
  await t.pump();
  await t.pump(const Duration(milliseconds: 300));
}

Future<void> _confirmCode(WidgetTester t) async {
  await _sendCode(t);
  await t.enterText(find.byKey(const ValueKey('code')), '123456');
  await t.tap(find.text(tr('تأكيد الكود')));
  await t.pump();
  await t.pump(const Duration(milliseconds: 300));
  // The keyboard's focus is not part of the picture.
  FocusManager.instance.primaryFocus?.unfocus();
  await t.pump();
}

typedef _Scene = ({
  bool signedIn,
  String role,
  Widget Function(TayarakApi api) build,
  Future<void> Function(WidgetTester t)? reach,
});

/// The next full hour, [hours] from now: a pharmacy's opening or closing time.
String _soon(int hours) {
  final at = DateTime.now().toUtc().add(Duration(hours: hours));
  return DateTime.utc(at.year, at.month, at.day, at.hour).toIso8601String();
}

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  final scenes = <String, _Scene>{
    'v5-sign-in': (
      signedIn: false,
      role: 'CUSTOMER',
      build: (api) => Scaffold(
        body: PageBody(
          children: [
            SignInCard(api: api, role: 'CUSTOMER', onSignedIn: () async {}),
          ],
        ),
      ),
      reach: null,
    ),
    'v5-sign-up-email': (
      signedIn: false,
      role: 'CUSTOMER',
      build: (api) =>
          EmailAccountScreen(api: api, recovery: false, rider: false),
      reach: null,
    ),
    'v5-sign-up-code': (
      signedIn: false,
      role: 'CUSTOMER',
      build: (api) =>
          EmailAccountScreen(api: api, recovery: false, rider: false),
      reach: _sendCode,
    ),
    'v5-sign-up-details': (
      signedIn: false,
      role: 'RIDER',
      build: (api) =>
          EmailAccountScreen(api: api, recovery: false, rider: true),
      reach: _confirmCode,
    ),
    'v5-sign-up-google': (
      signedIn: false,
      role: 'CUSTOMER',
      build: (api) => EmailAccountScreen(
        api: api,
        recovery: false,
        rider: false,
        google: GoogleNewAccount('t' * 43, 'ahmed@gmail.com', 'أحمد محمود'),
      ),
      reach: null,
    ),
    'v5-activation': (
      signedIn: false,
      role: 'RIDER',
      build: (api) => AccountTaskScreen(api: api, task: AccountTask.activate),
      reach: null,
    ),
    'v5-account': (
      signedIn: true,
      role: 'CUSTOMER',
      build: (api) => AccountScreen(api: api),
      reach: null,
    ),
    'v5-notifications': (
      signedIn: true,
      role: 'CUSTOMER',
      build: (api) =>
          NotificationsScreen(api: api, onOrder: (context, id) async {}),
      reach: null,
    ),
    'v5-support': (
      signedIn: true,
      role: 'CUSTOMER',
      build: (api) => SupportScreen(api: api),
      reach: null,
    ),
    'v5-support-request': (
      signedIn: true,
      role: 'CUSTOMER',
      build: (api) => SupportRequestScreen(api: api),
      reach: null,
    ),
    'v5-support-request-order': (
      signedIn: true,
      role: 'RIDER',
      build: (api) => SupportRequestScreen(
        api: api,
        orderId: 'order-abc123',
        initialTopic: 'DELIVERY',
        initialText: 'العميل مش بيرد وأنا قدام العمارة من 10 دقايق',
      ),
      reach: null,
    ),
    'v5-support-thread': (
      signedIn: true,
      role: 'CUSTOMER',
      build: (api) => SupportThreadScreen(api: api, ticketId: '1'),
      reach: null,
    ),
    'v5-pharmacies': (
      signedIn: true,
      role: 'CUSTOMER',
      build: (api) =>
          PharmacyListScreen(api: api, regionId: 'r1', area: 'ديروط'),
      reach: null,
    ),
  };

  for (final MapEntry(key: name, value: scene) in scenes.entries) {
    for (final language in AppLanguage.values) {
      final id = 'shared-$name-${language.name}';
      testWidgets('$id: direction, layout, targets and contrast', (t) async {
        await loadRealFonts(t);
        final handle = t.ensureSemantics();
        t.view.physicalSize = const Size(1170, 2532);
        t.view.devicePixelRatio = 3;
        addTearDown(t.view.reset);
        final api = await _api(signedIn: scene.signedIn, role: scene.role);
        appLanguage.value = language;
        await t.pumpWidget(tourApp(scene.build(api), language: language));
        await t.pumpAndSettle();
        await scene.reach?.call(t);
        await checkScreen(t, id);
        await t.pumpWidget(const SizedBox());
        api.close();
        handle.dispose();
      });
    }

    testWidgets('shared-$name: nothing overflows at twice the text size', (
      t,
    ) async {
      t.view.physicalSize = const Size(1170, 2532);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      final api = await _api(signedIn: scene.signedIn, role: scene.role);
      await t.pumpWidget(
        tourApp(scene.build(api), language: AppLanguage.ar, scale: 2),
      );
      await t.pumpAndSettle();
      await scene.reach?.call(t);
      expect(t.takeException(), isNull, reason: 'shared-$name');
      // Down the whole screen, so every part of it is laid out once.
      final list = find.byType(Scrollable).first;
      for (var i = 0; i < 8; i++) {
        await t.drag(list, const Offset(0, -400), warnIfMissed: false);
        await t.pump();
        expect(t.takeException(), isNull, reason: 'shared-$name after $i');
      }
      await t.pumpWidget(const SizedBox());
      api.close();
    });
  }
}
