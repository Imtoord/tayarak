import 'dart:async';
import 'dart:convert';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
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

/// Firebase's side of push, by hand.
class _Messages implements PushMessages {
  final addresses = StreamController<String>.broadcast(sync: true);
  final taps = StreamController<RemoteMessage>.broadcast(sync: true);
  final front = StreamController<RemoteMessage>.broadcast(sync: true);

  /// The push that opened the app.
  RemoteMessage? opening;
  Future<void> Function() starting = () async {}, asking = () async {};
  Future<String?> Function() reading = () async => 'address-1';
  int asked = 0;

  @override
  Future<void> start() => starting();
  @override
  Future<void> askPermission() {
    asked++;
    return asking();
  }

  @override
  Future<String?> address() => reading();
  @override
  Stream<String> get newAddresses => addresses.stream;
  @override
  Future<RemoteMessage?> first() async => opening;
  @override
  Stream<RemoteMessage> get opened => taps.stream;
  @override
  Stream<RemoteMessage> get arrived => front.stream;
}

/// One phone and the service's rows of who gets its pushes. Every sign-in is another person.
class _Phone {
  _Phone() {
    PushNotices.attach(
      api,
      onOpen: (target) => opened.add(target?.id),
      messages: messages,
    );
  }

  final messages = _Messages();
  final calls = <String>[], opened = <String?>[];

  /// The address, and whose pushes it gets.
  final rows = <String, String>{};
  final _sessions = <String, String>{};
  int _people = 0, open = 0, mostOpen = 0;

  /// What a registration meets on its way: a wait, or a dead network.
  Future<void> Function() onTheWay = () async {};

  /// The registration is saved, and its answer never arrives.
  bool answerLost = false;

  static Future<void> dead() async =>
      throw http.ClientException('Connection refused');

  int get registrations => calls.where((call) => call == 'POST devices').length;

  late final api = TayarakApi(
    base: Uri.parse('http://127.0.0.1:3001/api/'),
    transport: MockClient((request) async {
      final path = request.url.path.replaceFirst('/api/', '');
      calls.add('${request.method} $path');
      http.Response json(Object body, [int status = 200]) => http.Response(
        jsonEncode(body),
        status,
        headers: {'content-type': 'application/json'},
      );
      if (path == 'auth/login') {
        final access = 'A${++_people}'.padRight(43, 'x');
        _sessions['Bearer $access'] = 'person-$_people';
        return json({
          'accessToken': access,
          'tokenType': 'Bearer',
          'expiresAt': DateTime.now()
              .add(const Duration(minutes: 15))
              .toIso8601String(),
        });
      }
      final session = request.headers['Authorization'];
      if (path == 'auth/logout') {
        _sessions.remove(session);
        return http.Response('', 204);
      }
      if (path == 'devices') {
        final address = (jsonDecode(request.body) as Json)['token'] as String;
        if (request.method == 'DELETE') {
          rows.removeWhere(
            (key, person) => key == address && person == _sessions[session],
          );
          return json({});
        }
        mostOpen = ++open > mostOpen ? open : mostOpen;
        try {
          await onTheWay();
        } finally {
          open--;
        }
        final person = _sessions[session];
        if (person == null) return json({'message': 'Unauthorized'}, 401);
        rows[address] = person;
        if (answerLost) throw http.ClientException('Connection closed');
        return json({});
      }
      return json({
        'id': _sessions[session],
        'displayName': 'عميل',
        'role': 'CUSTOMER',
      });
    }),
  );

  Future<void> signIn(WidgetTester tester) async {
    await api.login(
      '+201000000000',
      'long password!!',
      requiredRole: 'CUSTOMER',
    );
    await settle(tester);
  }

  Future<void> signOut(WidgetTester tester) async {
    final out = api.logout();
    await settle(tester);
    await out;
  }

  static Future<void> settle(WidgetTester tester) =>
      tester.pump(const Duration(milliseconds: 1));

  /// The person leaves the app and comes back to it.
  static Future<void> comeBack(WidgetTester tester) async {
    tester.binding
      ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
      ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
  }
}

RemoteMessage _push(String order) => RemoteMessage(
  messageId: 'message-$order',
  notification: RemoteNotification(title: 'طلب $order'),
  data: {'kind': 'ORDER_CREATED', 'orderId': order},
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

  test('registers an iPhone as one', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final service = _Service();
    final api = _api(service);
    await api.login(
      '+201000000000',
      'long password!!',
      requiredRole: 'CUSTOMER',
    );
    await api.registerDevice('fcm-token-4');
    expect(service.bodies['POST devices'], {
      'token': 'fcm-token-4',
      'platform': 'IOS',
    });
  });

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

  testWidgets(
    'a push that is tapped or arrives while the registration fails still opens and shows; the next return registers',
    (tester) async {
      const notices = MethodChannel('tayarak/notices');
      final shown = <Object?>[];
      final platform = tester.binding.defaultBinaryMessenger;
      platform.setMockMethodCallHandler(notices, (call) async {
        shown.add((call.arguments as Map)['title']);
        return null;
      });
      addTearDown(() => platform.setMockMethodCallHandler(notices, null));
      final phone = _Phone()
        ..messages.opening = _push('o1')
        ..messages.asking = (() => Completer<void>().future)
        ..onTheWay = _Phone.dead;
      await phone.signIn(tester);
      expect(phone.registrations, 1);
      expect(phone.opened, ['o1'], reason: 'the push that opened the app');
      phone.messages.taps.add(_push('o2'));
      expect(phone.opened, ['o1', 'o2']);
      phone.messages.front.add(_push('o3'));
      await tester.pump();
      expect(shown, ['طلب o3']);

      phone.onTheWay = () async {};
      await _Phone.comeBack(tester);
      expect(phone.rows, {'address-1': 'person-1'});
      // Registered: nothing goes out again, and the first push is not opened twice.
      await _Phone.comeBack(tester);
      await tester.pump(const Duration(hours: 2));
      expect(phone.registrations, 2);
      expect(phone.opened, ['o1', 'o2']);
      expect(phone.messages.asked, 1);

      await phone.signOut(tester);
      expect(phone.rows, isEmpty);
      phone.messages.taps.add(_push('o4'));
      phone.messages.front.add(_push('o4'));
      await tester.pump();
      expect(phone.opened, ['o1', 'o2'], reason: 'the person has left');
      expect(shown, ['طلب o3']);
    },
  );

  testWidgets(
    'a registration that keeps failing is repeated after longer and longer pauses',
    (tester) async {
      final phone = _Phone(), at = <DateTime>[];
      phone.onTheWay = () {
        at.add(tester.binding.clock.now());
        return _Phone.dead();
      };
      await phone.signIn(tester);
      for (var minute = 0; minute < 3 * 60; minute++) {
        await tester.pump(const Duration(minutes: 1));
      }
      final pauses = [
        for (var i = 1; i < at.length; i++) at[i].difference(at[i - 1]),
      ];
      expect(pauses.length, greaterThan(5));
      expect(pauses, [...pauses]..sort());
      expect(pauses.first, lessThanOrEqualTo(const Duration(minutes: 1)));
      expect(pauses.last, lessThanOrEqualTo(const Duration(minutes: 10)));
      // The service takes 30 device updates an hour from one person.
      final firstHour = at.first.add(const Duration(hours: 1));
      expect(at.where((time) => time.isBefore(firstHour)).length, lessThan(15));
      phone.onTheWay = () async {};
      await tester.pump(const Duration(minutes: 10));
      expect(phone.rows, {'address-1': 'person-1'});
      await phone.signOut(tester);
    },
  );

  testWidgets('tries to register never pile up', (tester) async {
    final phone = _Phone()..onTheWay = () => Completer<void>().future;
    await phone.signIn(tester);
    for (var i = 0; i < 5; i++) {
      await _Phone.comeBack(tester);
    }
    expect(phone.registrations, 1, reason: 'one is still on its way');
    // It took too long. A return tries at once, and then the pause of the one before does not add another.
    await tester.pump(const Duration(seconds: 13));
    await _Phone.comeBack(tester);
    expect(phone.registrations, 2);
    await tester.pump(const Duration(seconds: 40));
    expect(phone.registrations, 2);
    await phone.signOut(tester);
    await tester.pump(const Duration(hours: 2));
    expect(phone.registrations, 2);
  });

  testWidgets(
    'signing out while the registration is on its way waits for it, then takes it back',
    (tester) async {
      final phone = _Phone(), arrives = Completer<void>();
      phone.onTheWay = () => arrives.future;
      await phone.signIn(tester);
      phone.calls.clear();
      final out = phone.api.logout();
      await tester.pump(const Duration(seconds: 2));
      expect(phone.calls, isEmpty);
      arrives.complete();
      await _Phone.settle(tester);
      await out;
      expect(phone.calls, ['DELETE devices', 'POST auth/logout']);
      expect(phone.rows, isEmpty);
      await _Phone.comeBack(tester);
      await tester.pump(const Duration(hours: 2));
      expect(phone.calls, hasLength(2));
    },
  );

  testWidgets(
    'signing out does not wait long for a registration, and sends nothing for the person afterwards',
    (tester) async {
      final phone = _Phone(), arrives = Completer<void>();
      phone.onTheWay = () => arrives.future;
      await phone.signIn(tester);
      phone.calls.clear();
      final out = phone.api.logout();
      await tester.pump(const Duration(seconds: 6));
      await out;
      expect(phone.calls, ['POST auth/logout']);
      arrives.complete();
      await _Phone.settle(tester);
      await _Phone.comeBack(tester);
      await tester.pump(const Duration(hours: 2));
      expect(phone.calls, ['POST auth/logout']);
      expect(phone.rows, isEmpty);
    },
  );

  testWidgets(
    'a registration whose answer was lost is taken back at sign-out',
    (tester) async {
      final phone = _Phone()..answerLost = true;
      await phone.signIn(tester);
      expect(phone.rows, {'address-1': 'person-1'});
      await phone.signOut(tester);
      expect(phone.rows, isEmpty);
    },
  );

  testWidgets(
    'nothing of the person who left goes on for the next one on the phone',
    (tester) async {
      final phone = _Phone(), reading = Completer<String?>();
      phone.messages.reading = () => reading.future;
      await phone.signIn(tester);
      await phone.signOut(tester);
      expect(phone.registrations, 0);

      phone.messages.reading = () async => 'address-1';
      await phone.signIn(tester);
      expect(phone.rows, {'address-1': 'person-2'});
      reading.complete('address-1');
      await tester.pump(const Duration(hours: 2));
      expect(phone.registrations, 1);
      phone.messages.taps.add(_push('o1'));
      expect(phone.opened, ['o1'], reason: 'once, and not for both');
      await phone.signOut(tester);
      expect(phone.rows, isEmpty);
    },
  );

  testWidgets(
    'a new address is registered, again if that fails, and every address is taken back at sign-out',
    (tester) async {
      final phone = _Phone();
      await phone.signIn(tester);
      phone.onTheWay = _Phone.dead;
      phone.messages.addresses.add('address-2');
      await _Phone.settle(tester);
      expect(phone.rows, {'address-1': 'person-1'});
      phone.onTheWay = () async {};
      await _Phone.comeBack(tester);
      expect(phone.rows.keys, ['address-1', 'address-2']);
      await phone.signOut(tester);
      expect(phone.rows, isEmpty);
    },
  );

  testWidgets(
    'Firebase that did not start, an address that is not there yet and a failed question do not end it',
    (tester) async {
      final phone = _Phone();
      phone.messages
        ..starting = (() async => throw PlatformException(code: 'start'))
        ..asking = (() async => throw PlatformException(code: 'running'))
        ..reading = (() async => null);
      await phone.signIn(tester);
      expect(phone.messages.asked, 0);
      phone.messages.starting = () async {};
      await _Phone.comeBack(tester);
      expect((phone.messages.asked, phone.registrations), (1, 0));
      phone.messages.reading = () async => 'address-1';
      await _Phone.comeBack(tester);
      expect(phone.rows, {'address-1': 'person-1'});
      expect(phone.messages.asked, 1, reason: 'the person is asked once');
      await phone.signOut(tester);
    },
  );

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
