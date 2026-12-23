import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// A fake service for roadmap F5d: 15-minute access tokens and a refresh token that changes on every use.
class FakeService {
  FakeService({this.role = 'RIDER'});
  final String role;
  int issued = 0, refreshes = 0, uploads = 0;
  String access = '', refresh = '';
  bool offline = false, refreshRefused = false, expireAccess = false;

  /// How far the phone's clock is ahead of the service's.
  Duration phoneAhead = Duration.zero;
  DateTime get now => DateTime.now().toUtc().subtract(phoneAhead);

  /// What auth/refresh answers instead of new tokens, for example 503.
  int? refreshStatus;

  /// Thrown for every request while set, as the phone's network would.
  Exception? broken;
  final logins = <Map<String, dynamic>>[], signUps = <Map<String, dynamic>>[];
  final seenTokens = <String>[];

  String next() => String.fromCharCode(65 + issued++).padRight(43, 'x');
  http.Response json(dynamic body, [int status = 200]) => http.Response(
    jsonEncode(body),
    status,
    headers: {'content-type': 'application/json', 'date': HttpDate.format(now)},
  );
  Map<String, dynamic> pair() {
    access = next();
    refresh = next();
    // A token that runs out 31 seconds from now is old a moment later: the app renews 30 seconds before the end.
    final ends = now.add(
      expireAccess ? const Duration(seconds: 31) : const Duration(minutes: 15),
    );
    return {
      'accessToken': access,
      'tokenType': 'Bearer',
      'expiresAt': ends.toIso8601String(),
      'refreshToken': refresh,
      'refreshExpiresAt': now.add(const Duration(days: 30)).toIso8601String(),
    };
  }

  late final client = MockClient((request) async {
    final path = request.url.path;
    if (broken case final problem?) throw problem;
    if (path.endsWith('/sign-up')) {
      final body = jsonDecode(request.body) as Map<String, dynamic>;
      signUps.add(body);
      final answer = pair();
      return json(
        body['keepSignedIn'] == true
            ? answer
            : (answer
                ..remove('refreshToken')
                ..remove('refreshExpiresAt')),
        201,
      );
    }
    if (path.endsWith('auth/login')) {
      logins.add(jsonDecode(request.body) as Map<String, dynamic>);
      return json(pair());
    }
    if (path.endsWith('auth/refresh')) {
      refreshes++;
      if (offline) throw http.ClientException('offline');
      if (refreshStatus case final status?) return json({}, status);
      final sent = (jsonDecode(request.body) as Map)['refreshToken'];
      if (refreshRefused || sent != refresh) return json({}, 401);
      return json(pair());
    }
    final auth = request.headers['Authorization'] ?? '';
    seenTokens.add(auth);
    if (path.endsWith('auth/logout')) return http.Response('', 204);
    if (auth != 'Bearer $access') return json({}, 401);
    if (path.endsWith('auth/me')) {
      return json({'id': 'u1', 'displayName': 'مندوب', 'role': role});
    }
    if (path.endsWith('rider/photo')) {
      if (request.method == 'POST') uploads++;
      return http.Response.bytes(
        [0xFF, 0xD8],
        200,
        headers: {'content-type': 'image/jpeg'},
      );
    }
    return json([]);
  });
}

TayarakApi apiFor(FakeService service, [SessionStore? store]) => TayarakApi(
  base: Uri.parse('http://127.0.0.1:3001/api/'),
  transport: service.client,
  store: store,
);

void main() {
  test('without a store nothing is kept and the app does not ask to stay signed in', () async {
    final service = FakeService();
    final api = apiFor(service);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    expect(service.logins.single.containsKey('keepSignedIn'), isFalse);
    expect(await api.restore(requiredRole: 'RIDER'), isNull);
  });

  test('the app says which account of a shared number it signs in to; the portal roles do not', () async {
    for (final role in ['RIDER', 'CUSTOMER', 'MERCHANT']) {
      final service = FakeService(role: role);
      await apiFor(service)
          .login('+201000000000', 'long password!!', requiredRole: role);
      expect(service.logins.single['role'], role == 'MERCHANT' ? isNull : role);
    }
  });

  test('with a store: asks to stay signed in, keeps only the refresh token, and renews before an expired token is sent', () async {
    final service = FakeService(), store = MemorySessionStore();
    final api = apiFor(service, store);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    expect(service.logins.single['keepSignedIn'], isTrue);
    expect(store.value, service.refresh);

    await api.regions(); // still fresh: no renewal
    expect(service.refreshes, 0);
    final before = service.refresh;
    service.access = 'stale'.padRight(
      43,
      'y',
    ); // the service no longer accepts the old access token
    await api.regions();
    expect(service.refreshes, 1, reason: 'a 401 renews once and retries');
    expect(store.value, isNot(before));
    expect(service.seenTokens.last, 'Bearer ${service.access}');
    expect(api.authenticated, isTrue);
  });

  test('two requests at once share one renewal, so the refresh token is never sent twice', () async {
    final service = FakeService(), store = MemorySessionStore();
    final api = apiFor(service, store);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    service.access = 'stale'.padRight(43, 'y');
    await Future.wait([api.regions(), api.regions(), api.regions()]);
    expect(service.refreshes, 1);
    expect(api.authenticated, isTrue);
  });

  test(
    'offline renewal keeps the stored token; a refused renewal forgets it',
    () async {
      final service = FakeService(), store = MemorySessionStore();
      final api = apiFor(service, store);
      await api.login(
        '+201000000000',
        'long password!!',
        requiredRole: 'RIDER',
      );
      service.access = 'stale'.padRight(43, 'y');
      service.offline = true;
      await expectLater(
        api.regions(),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)),
      );
      expect(store.value, isNotNull, reason: 'offline is not signed out');
      expect(api.authenticated, isTrue);

      final again = apiFor(service, store);
      service.offline = false;
      service.refreshRefused = true;
      expect(await again.restore(requiredRole: 'RIDER'), isNull);
      expect(store.value, isNull);
      expect(again.authenticated, isFalse);
    },
  );

  test('a new launch restores the session from the store; the wrong app role signs out', () async {
    final service = FakeService(), store = MemorySessionStore();
    await apiFor(
      service,
      store,
    ).login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    final relaunched = apiFor(service, store);
    final me = await relaunched.restore(requiredRole: 'RIDER');
    expect(me?.role, 'RIDER');
    expect(relaunched.authenticated, isTrue);
    expect(store.value, service.refresh, reason: 'the used token was replaced');

    final customerApp = apiFor(service, store);
    expect(await customerApp.restore(requiredRole: 'CUSTOMER'), isNull);
    expect(store.value, isNull);
  });

  test('a phone clock an hour wrong neither blocks sign-in nor renews the token on every request', () async {
    for (final hours in [1, -1]) {
      final service = FakeService()..phoneAhead = Duration(hours: hours);
      final store = MemorySessionStore();
      final api = apiFor(service, store);
      await api.login(
        '+201000000000',
        'long password!!',
        requiredRole: 'RIDER',
      );
      await api.regions();
      await api.regions();
      expect(service.refreshes, 0, reason: '$hours h, after signing in');

      final relaunched = apiFor(service, store);
      expect(await relaunched.restore(requiredRole: 'RIDER'), isNotNull);
      await relaunched.regions();
      await relaunched.regions();
      expect(service.refreshes, 1, reason: '$hours h, one for the new launch');
    }
    // The clock correction is shared by the whole app: leave it at zero.
    await apiFor(FakeService())
        .login('+201000000000', 'long password!!', requiredRole: 'RIDER');
  });

  test(
    'a shut shop says the right day when the phone is a day ahead',
    () async {
      final service = FakeService()..phoneAhead = const Duration(days: 1);
      await apiFor(service)
          .login('+201000000000', 'long password!!', requiredRole: 'RIDER');
      final shop = Branch.fromJson({
        'id': 'b1',
        'label': 'فرع',
        'vendor': {'name': 'محل', 'category': 'RESTAURANT'},
        'openNow': false,
        'nextOpensAt': service.now
            .add(const Duration(days: 1))
            .toIso8601String(),
      });
      expect(shop.closedLine(), contains('بكرة'));
      await apiFor(FakeService())
          .login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    },
  );

  test('opened offline: the session waits, and opens when the service answers again', () async {
    final service = FakeService(), store = MemorySessionStore();
    await apiFor(
      service,
      store,
    ).login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    final kept = store.value;
    final api = apiFor(service, store);
    expect(api.sessionWaiting, isFalse);
    await api.findSession();
    expect(api.sessionWaiting, isTrue);

    service.offline = true;
    expect(await api.restore(requiredRole: 'RIDER'), isNull);
    expect(api.sessionWaiting, isTrue);
    expect(store.value, kept);
    service.offline = false;
    for (final status in [429, 503]) {
      service.refreshStatus = status;
      expect(await api.restore(requiredRole: 'RIDER'), isNull);
      expect(api.sessionWaiting, isTrue, reason: '$status is not a refusal');
      expect(store.value, kept);
    }

    service.refreshStatus = null;
    final before = service.refreshes;
    // The button and the app coming back may both ask at once.
    final both = await Future.wait([
      api.restore(requiredRole: 'RIDER'),
      api.restore(requiredRole: 'RIDER'),
    ]);
    expect(both.map((me) => me?.role), ['RIDER', 'RIDER']);
    expect(service.refreshes, before + 1, reason: 'the token is sent once');
    expect(api.authenticated, isTrue);
    expect(api.sessionWaiting, isFalse);
  });

  test(
    'a session the service refuses does not wait: the person signs in again',
    () async {
      final service = FakeService()..refreshRefused = true;
      final store = MemorySessionStore()..value = 'R' * 43;
      final api = apiFor(service, store);
      await api.findSession();
      expect(await api.restore(requiredRole: 'RIDER'), isNull);
      expect(api.sessionWaiting, isFalse);
      expect(store.value, isNull);

      final fresh = apiFor(service, MemorySessionStore());
      await fresh.findSession();
      expect(fresh.sessionWaiting, isFalse, reason: 'nothing is kept');
    },
  );

  test(
    'a new account stays signed in like a sign-in, and replaces an earlier one',
    () async {
      for (final role in ['CUSTOMER', 'RIDER']) {
        final service = FakeService(role: role);
        final store = MemorySessionStore()..value = 'earlier'.padRight(43, 'z');
        final api = apiFor(service, store);
        role == 'RIDER'
            ? await api.riderSignUp(
                'ticket',
                name: 'اسم',
                phone: '+201000000000',
                regionId: 'r1',
                vehicle: 'BICYCLE',
                password: 'long password!!',
              )
            : await api.customerSignUp(
                'ticket',
                name: 'اسم',
                phone: '+201000000000',
                password: 'long password!!',
              );
        expect(service.signUps.single['keepSignedIn'], isTrue);
        expect(store.value, service.refresh);
        final relaunched = apiFor(service, store);
        expect((await relaunched.restore(requiredRole: role))?.role, role);
      }
      // Without a refresh token in the answer, the earlier account must not open on the next launch.
      final store = MemorySessionStore()..value = 'earlier'.padRight(43, 'z');
      final api = TayarakApi(
        base: Uri.parse('http://127.0.0.1:3001/api/'),
        store: store,
        transport: MockClient(
          (request) async => http.Response(
            request.url.path.endsWith('auth/me')
                ? '{"id": "u1", "displayName": "x", "role": "CUSTOMER"}'
                : jsonEncode({
                    'accessToken': 'A' * 43,
                    'expiresAt': DateTime.now()
                        .add(const Duration(hours: 8))
                        .toIso8601String(),
                  }),
            200,
          ),
        ),
      );
      await api.customerSignUp(
        'ticket',
        name: 'اسم',
        phone: '+201000000000',
        password: 'long password!!',
      );
      expect(api.authenticated, isTrue);
      expect(store.value, isNull);
    },
  );

  test('pictures follow the session rules of every other request', () async {
    final service = FakeService()..expireAccess = true;
    final store = MemorySessionStore();
    final api = apiFor(service, store);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    await Future<void>.delayed(const Duration(milliseconds: 1100));
    Matcher refused(int status, String message) => throwsA(
      isA<ApiException>()
          .having((e) => e.status, 'status', status)
          .having((e) => e.message, 'message', message),
    );
    // An old token and no network: not an ended session.
    service.offline = true;
    await expectLater(
      api.submitRiderPhoto([0xFF, 0xD8], 'k1'),
      refused(0, 'مفيش اتصال بالخدمة. جرّب تاني.'),
    );
    expect(await api.ownRiderPhoto(), isNull);
    expect(api.authenticated, isTrue);
    expect(store.value, isNotNull);

    // The network is back: both renew first and go through.
    service
      ..offline = false
      ..expireAccess = false;
    expect(await api.ownRiderPhoto(), [0xFF, 0xD8]);
    await api.submitRiderPhoto([0xFF, 0xD8], 'k1');
    expect(service.uploads, 1);

    service
      ..access = 'stale'.padRight(43, 'y')
      ..refreshRefused = true;
    await expectLater(
      api.submitRiderPhoto([0xFF, 0xD8], 'k2'),
      refused(401, 'الجلسة انتهت. سجّل دخولك من جديد.'),
    );
    expect(api.authenticated, isFalse);
    expect(store.value, isNull);
  });

  test('any failure of the connection reads as no connection', () async {
    final service = FakeService();
    final api = apiFor(service);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    for (final problem in [
      const HandshakeException('a Wi-Fi sign-in page'),
      const SocketException('reset while the answer was read'),
    ]) {
      service.broken = problem;
      for (final call in [
        api.regions,
        () => api.submitRiderPhoto([0xFF, 0xD8], 'k'),
      ]) {
        await expectLater(
          call(),
          throwsA(
            isA<ApiException>()
                .having((e) => e.status, 'status', 0)
                .having(
                  (e) => e.message,
                  'message',
                  'مفيش اتصال بالخدمة. جرّب تاني.',
                ),
          ),
        );
      }
    }
  });

  test('sign-out clears the store', () async {
    final service = FakeService(), store = MemorySessionStore();
    final api = apiFor(service, store);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    await api.logout();
    expect(store.value, isNull);
    expect(api.authenticated, isFalse);
  });
}
