// QA 2026-12-17: a request that met a dropped connection failed as «مفيش اتصال بالخدمة» even when resending it was
// safe. A read, or a write with an Idempotency-Key, is sent once more; any other write is not.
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
    expect((await a.liveRegionStatus('r1')).live, isFalse);
    expect(seen, ['GET false', 'GET false']);
  });

  test(
    'a write with an Idempotency-Key is sent once more, then gives up',
    () async {
      final a = await api();
      drops = 1;
      await a.livePayShop('v1', 100, key: 'k1');
      expect(seen, ['POST true', 'POST true']);
      drops = 2;
      seen.clear();
      await expectLater(
        a.livePayShop('v1', 100, key: 'k1'),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)),
      );
      expect(seen.length, 2, reason: 'only one more try');
    },
  );
}
