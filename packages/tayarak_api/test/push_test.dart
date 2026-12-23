import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/chat_screen.dart';
import 'package:tayarak_api/notifications_screen.dart';
import 'package:tayarak_api/push.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// Push registration (docs/production/PUSH.md): the client's sign-in and sign-out hooks and the device calls.
class _Service {
  final calls = <String>[];
  final bodies = <String, Map<String, dynamic>>{};
  bool loggedOut = false;
  final access = 'A'.padRight(43, 'x');

  http.Response json(dynamic body, [int status = 200]) => http.Response(
    jsonEncode(body),
    status,
    headers: {'content-type': 'application/json'},
  );

  late final client = MockClient((request) async {
    final path = request.url.path.replaceFirst('/api/', '');
    calls.add('${request.method} $path');
    if (request.body.isNotEmpty) {
      bodies['${request.method} $path'] =
          jsonDecode(request.body) as Map<String, dynamic>;
    }
    if (path == 'auth/login') {
      return json({
        'accessToken': access,
        'tokenType': 'Bearer',
        'expiresAt': DateTime.now()
            .add(const Duration(minutes: 15))
            .toIso8601String(),
      });
    }
    if (path == 'auth/logout') {
      loggedOut = true;
      return http.Response('', 204);
    }
    if (request.headers['Authorization'] != 'Bearer $access' || loggedOut) {
      return json({'message': 'Unauthorized'}, 401);
    }
    if (path == 'auth/me') {
      return json({'id': 'u1', 'displayName': 'عميل', 'role': 'CUSTOMER'});
    }
    if (path == 'devices') return json({});
    return json([]);
  });
}

TayarakApi _api(_Service service) => TayarakApi(
  base: Uri.parse('http://127.0.0.1:3001/api/'),
  transport: service.client,
);

void main() {
  test('sign-in runs the push hook once, after the person is known', () async {
    final service = _Service();
    final api = _api(service);
    var signedIn = 0;
    api.onSignedIn = () async {
      signedIn++;
      expect(api.identity?.role, 'CUSTOMER');
    };
    await api.login(
      '+201000000000',
      'long password!!',
      requiredRole: 'CUSTOMER',
    );
    await pumpEventQueue();
    expect(signedIn, 1);
  });

  test('a failing push hook never stops signing in', () async {
    final service = _Service();
    final api = _api(service);
    api.onSignedIn = () async => throw StateError('no Google services');
    final me = await api.login(
      '+201000000000',
      'long password!!',
      requiredRole: 'CUSTOMER',
    );
    await pumpEventQueue();
    expect(me.role, 'CUSTOMER');
    expect(api.authenticated, isTrue);
  });

  test(
    'sign-out removes this phone first, while the session still works',
    () async {
      final service = _Service();
      final api = _api(service);
      api.onSigningOut = () => api.removeDevice('fcm-token-1');
      await api.login(
        '+201000000000',
        'long password!!',
        requiredRole: 'CUSTOMER',
      );
      await api.logout();
      expect(
        service.calls,
        containsAllInOrder(['DELETE devices', 'POST auth/logout']),
      );
      expect(service.bodies['DELETE devices'], {'token': 'fcm-token-1'});
      expect(api.authenticated, isFalse);
    },
  );

  test('a failing sign-out hook never stops signing out', () async {
    final service = _Service();
    final api = _api(service);
    api.onSigningOut = () async => throw StateError('offline');
    await api.login(
      '+201000000000',
      'long password!!',
      requiredRole: 'CUSTOMER',
    );
    await api.logout();
    expect(service.loggedOut, isTrue);
    expect(api.authenticated, isFalse);
  });

  test(
    'registers this phone as Android, with only the token and version',
    () async {
      final service = _Service();
      final api = _api(service);
      await api.login(
        '+201000000000',
        'long password!!',
        requiredRole: 'CUSTOMER',
      );
      await api.registerDevice('fcm-token-2');
      expect(service.bodies['POST devices'], {
        'token': 'fcm-token-2',
        'platform': 'ANDROID',
      });
      await api.registerDevice('fcm-token-3', appVersion: '0.1.0+1');
      expect(service.bodies['POST devices'], {
        'token': 'fcm-token-3',
        'platform': 'ANDROID',
        'appVersion': '0.1.0+1',
      });
    },
  );

  test('a push names its conversation; anything unknown opens the list', () {
    final chat = PushTarget.from({
      'kind': 'CHAT_MESSAGE',
      'orderId': 'o1',
      'channel': 'rider',
      'noticeId': 'n1',
    })!;
    expect((chat.isChat, chat.id, chat.channel), (true, 'o1', 'rider'));
    final request = PushTarget.from({
      'kind': 'ANYTHING_CHAT_MESSAGE',
      'anythingOrderId': 'a1',
      'noticeId': 'n2',
    })!;
    expect((request.isChat, request.channel), (true, anythingChatChannel));
    expect((request.isAnything, chat.isAnything), (false, false));
    final budget = PushTarget.from({
      'kind': 'ANYTHING_BUDGET_REQUEST',
      'anythingOrderId': 'a1',
      'noticeId': 'n3',
    })!;
    expect((budget.isChat, budget.isAnything, budget.id), (false, true, 'a1'));
    // An older service sends no channel: the list opens, not a wrong conversation.
    expect(
      PushTarget.from({'kind': 'CHAT_MESSAGE', 'orderId': 'o1'})!.isChat,
      isFalse,
    );
    expect(PushTarget.from({'kind': 'ORDER_CREATED'}), isNull);
    expect(PushNotices.showsInFront(chat), isTrue);
    expect(PushNotices.showsInFront(null), isTrue);
  });

  testWidgets(
    'a tapped chat push opens its conversation, which then stays quiet',
    (tester) async {
      final service = _Service();
      final api = _api(service);
      await tester.runAsync(
        () => api.login(
          '+201000000000',
          'long password!!',
          requiredRole: 'CUSTOMER',
        ),
      );
      const target = PushTarget(
        kind: 'CHAT_MESSAGE',
        id: 'o1',
        channel: 'rider',
        noticeId: 'n1',
      );
      await tester.pumpWidget(
        MaterialApp(
          home: NotificationsScreen(api: api, first: target),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byType(ChatScreen), findsOneWidget);
      expect(PushNotices.showsInFront(target), isFalse);
      expect(service.calls, contains('POST notifications/n1/read'));
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 1));
      expect(PushNotices.showsInFront(target), isTrue);
    },
  );

  testWidgets('a tapped push about a request opens it and reads its notice', (
    tester,
  ) async {
    final service = _Service();
    final api = _api(service);
    await tester.runAsync(
      () => api.login(
        '+201000000000',
        'long password!!',
        requiredRole: 'CUSTOMER',
      ),
    );
    final opened = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: NotificationsScreen(
          api: api,
          first: const PushTarget(
            kind: 'ANYTHING_BUDGET_REQUEST',
            id: 'a1',
            channel: anythingChatChannel,
            noticeId: 'n3',
          ),
          onAnything: (context, id) async => opened.add(id),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(opened, ['a1']);
    expect(service.calls, contains('POST notifications/n3/read'));
    await tester.pumpWidget(const SizedBox());
  });

  test(
    'without the Firebase build settings push stays off and adds no hooks',
    () {
      expect(PushNotices.configured, isFalse);
      final api = _api(_Service());
      PushNotices.attach(api, onOpen: (_) {});
      expect(api.onSignedIn, isNull);
      expect(api.onSigningOut, isNull);
    },
  );
}
