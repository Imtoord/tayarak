// QA 2026-12-17: a request that met a dropped connection failed as «مفيش اتصال بالخدمة» even when resending it was
// safe. A read is sent once more; a write never is (the person retries it with the same key).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  late List<String> seen;
  late int drops;
  Future<TayarakApi> api() async {
    seen = [];
    drops = 0;
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path;
        if (path.endsWith('login')) {
          return json({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (path.endsWith('auth/me')) {
          return json({'id': 'me', 'role': 'RIDER', 'displayName': 'تجريبي'});
        }
        seen.add(
          '${request.method} ${request.headers['Idempotency-Key'] != null}',
        );
        if (drops > 0) {
          drops--;
          throw http.ClientException('Connection closed before full header');
        }
        if (path.endsWith('/status')) {
          return json({'liveCashOnDelivery': false});
        }
        return json({'entryId': 'e1', 'amountPiasters': 100}, 201);
      }),
    );
    await api.login(
      '+10000000000',
      'synthetic password',
      requiredRole: 'RIDER',
    );
    return api;
  }

  test('a read is sent once more after a dropped connection', () async {
    final a = await api();
    drops = 1;
    final answered = await a.liveRegionStatus('r1');
    expect(answered.live, isFalse);
    expect(answered.known, isTrue, reason: 'the service said closed');
    expect(seen, ['GET false', 'GET false']);
  });

  test(
    'a region status that never came is closed, but not known to be',
    () async {
      final a = await api();
      drops = 5;
      final status = await a.liveRegionStatus('r1');
      expect((status.live, status.known), (false, false));
    },
  );

  test(
    'a write is never resent by itself: the person retries with the same key',
    () async {
      final a = await api();
      drops = 1;
      await expectLater(
        a.livePayShop('v1', 100, key: 'k1'),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)),
      );
      expect(seen, ['POST true'], reason: 'one call only');
      await a.livePayShop('v1', 100, key: 'k1');
      expect(seen, ['POST true', 'POST true']);
    },
  );
}
