import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// A fake service for roadmap F5d: 15-minute access tokens and a refresh token that changes on every use.
class FakeService {
  FakeService({this.role = 'RIDER'});
  final String role;
  int issued = 0, refreshes = 0;
  String access = '', refresh = '';
  bool offline = false, refreshRefused = false, expireAccess = false;
  final logins = <Map<String, dynamic>>[];
  final seenTokens = <String>[];

  String next() => String.fromCharCode(65 + issued++).padRight(43, 'x');
  http.Response json(dynamic body, [int status = 200]) => http.Response(
    jsonEncode(body),
    status,
    headers: {'content-type': 'application/json'},
  );
  Map<String, dynamic> pair() {
    access = next();
    refresh = next();
    final ends = expireAccess
        ? DateTime.now().subtract(const Duration(seconds: 1))
        : DateTime.now().add(const Duration(minutes: 15));
    return {
      'accessToken': access,
      'tokenType': 'Bearer',
      'expiresAt': ends.toIso8601String(),
      'refreshToken': refresh,
      'refreshExpiresAt': DateTime.now()
          .add(const Duration(days: 30))
          .toIso8601String(),
    };
  }

  late final client = MockClient((request) async {
    final path = request.url.path;
    if (path.endsWith('auth/login')) {
      logins.add(jsonDecode(request.body) as Map<String, dynamic>);
      return json(pair());
    }
    if (path.endsWith('auth/refresh')) {
      refreshes++;
      if (offline) throw http.ClientException('offline');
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

  test('sign-out clears the store', () async {
    final service = FakeService(), store = MemorySessionStore();
    final api = apiFor(service, store);
    await api.login('+201000000000', 'long password!!', requiredRole: 'RIDER');
    await api.logout();
    expect(store.value, isNull);
    expect(api.authenticated, isFalse);
  });
}
