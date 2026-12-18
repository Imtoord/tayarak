import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

const token = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
http.Response json(dynamic body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json'},
);
http.Response loginResponse() => json({
  'accessToken': token,
  'expiresAt': DateTime.now().add(const Duration(hours: 1)).toIso8601String(),
});
void main() {
  test('client requires HTTPS outside development loopback and rejects credentials in URLs', () {
    for (final url in [
      'http://example.com/api',
      'https://user:password@example.com/api',
      'file:///api',
      'https://example.com/api?token=bad',
    ]) {
      expect(
        () => TayarakApi(base: Uri.parse(url)),
        throwsA(isA<ApiException>()),
      );
    }
    final api = TayarakApi(base: Uri.parse('http://10.0.2.2:3001/api'));
    expect(api.base.path, '/api/');
    api.close();
  });

  test('a release build refuses plain HTTP and local addresses, including the default', () {
    expect(TayarakApi.releaseBuild, isFalse); // tests run in debug mode
    for (final url in [
      'http://127.0.0.1:3001/api/',
      'http://10.0.2.2:3001/api/',
      'http://localhost:3001/api/',
      'https://localhost/api/',
      'https://127.0.0.1/api/',
      'http://api.example.test/api/',
    ]) {
      expect(
        () => TayarakApi.validateBase(Uri.parse(url), release: true),
        throwsA(isA<ApiException>()),
        reason: url,
      );
    }
    expect(
      TayarakApi.validateBase(
        Uri.parse('https://api.example.test/api'),
        release: true,
      ).toString(),
      'https://api.example.test/api/',
    );
    expect(
      TayarakApi.validateBase(
        Uri.parse('http://127.0.0.1:3001/api/'),
        release: false,
      ).host,
      '127.0.0.1',
    );
  });
  test('login verifies server identity, names only which account of the number, with no redirect token leakage', () async {
    final requests = <http.Request>[];
    final api = TayarakApi(
      base: Uri.parse('https://api.example.com/api/'),
      transport: MockClient((request) async {
        requests.add(request);
        expect(request.followRedirects, false);
        expect(request.url.query, isEmpty);
        return request.url.path.endsWith('login')
            ? loginResponse()
            : json({
                'id': 'customer-1',
                'displayName': 'حساب تجريبي',
                'role': 'CUSTOMER',
              });
      }),
    );
    final me = await api.login(
      '+10000000000',
      'synthetic password',
      requiredRole: 'CUSTOMER',
    );
    expect(me.id, 'customer-1');
    expect(api.authenticated, true);
    // `role` only picks which of the number's two accounts the password is checked against (a customer one and a
    // Rider one may share it); it grants nothing: the role used is the one auth/me returns.
    expect(jsonDecode(requests.first.body), {
      'phone': '+10000000000',
      'password': 'synthetic password',
      'role': 'CUSTOMER',
    });
    expect(requests.first.headers.containsKey('Authorization'), false);
    expect(requests.last.headers['Authorization'], 'Bearer $token');
    api.close();
  });
  test('wrong role revokes login and never treats client UI role as an authorization grant', () async {
    var logouts = 0;
    final api = TayarakApi(
      base: Uri.parse('https://api.example.com/api/'),
      transport: MockClient((request) async {
        if (request.url.path.endsWith('login')) {
          return loginResponse();
        }
        if (request.url.path.endsWith('logout')) {
          logouts++;
          return http.Response('', 204);
        }
        return json({
          'id': 'rider-1',
          'displayName': 'حساب تجريبي',
          'role': 'RIDER',
        });
      }),
    );
    await expectLater(
      api.login('+10000000000', 'synthetic password', requiredRole: 'CUSTOMER'),
      throwsA(isA<ApiException>()),
    );
    expect(api.authenticated, false);
    expect(logouts, 1);
    api.close();
  });
  test(
    'late private response after logout cannot revive old session data',
    () async {
      final pending = Completer<http.Response>();
      final api = TayarakApi(
        base: Uri.parse('https://api.example.com/api/'),
        transport: MockClient((request) async {
          if (request.url.path.endsWith('login')) {
            return loginResponse();
          }
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'customer-1',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          if (request.url.path.endsWith('logout')) {
            return http.Response('', 204);
          }
          return pending.future;
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password',
        requiredRole: 'CUSTOMER',
      );
      final response = api.regions();
      final expectation = expectLater(response, throwsA(isA<ApiException>()));
      await api.logout();
      pending.complete(
        json([
          {'id': 'region-1', 'name': 'تجريبي'},
        ]),
      );
      await expectation;
      expect(api.identity, isNull);
      api.close();
    },
  );
  test(
    'malformed money is rejected; 30 vendors and exact piasters remain intact',
    () {
      expect(
        () => Product.fromJson({
          'id': 'p',
          'name': 'منتج',
          'pricePiasters': 100.5,
        }),
        throwsA(isA<ApiException>()),
      );
      final cart = Cart.fromJson({
        'id': 'cart',
        'regionId': 'region',
        'version': 30,
        'productsTotalPiasters': 3030,
        'items': List.generate(
          30,
          (i) => {
            'productId': 'p$i',
            'branchId': 'b$i',
            'name': 'منتج $i',
            'qty': 1,
            'observedUnitPricePiasters': 101,
            'currentUnitPricePiasters': 101,
            'available': true,
            'priceChanged': false,
          },
        ),
      });
      expect(cart.lines.map((line) => line.branchId).toSet().length, 30);
      expect(cart.totalPiasters, 3030);
      expect(egp(101), contains('1.01'));
      // A negative amount under one pound keeps its sign; thousands are separated.
      expect(plainMessage(egp(-50)), '-0.50 ج.م');
      expect(plainMessage(egp(-123456)), '-1,234.56 ج.م');
      expect(plainMessage(egp(0)), '0.00 ج.م');
      expect(plainMessage(egp(99999)), '999.99 ج.م');
      expect(plainMessage(egp(12345675)), '123,456.75 ج.م');
      expect(plainMessage(egp(100000000)), '1,000,000.00 ج.م');
    },
  );
  test(
    'mutation retry preserves caller key, and 401 clears private memory',
    () async {
      final keys = <String?>[];
      var unauthorized = false;
      final api = TayarakApi(
        base: Uri.parse('https://api.example.com/api/'),
        transport: MockClient((request) async {
          if (request.url.path.endsWith('login')) {
            return loginResponse();
          }
          if (request.url.path.endsWith('me')) {
            return json({
              'id': 'customer-1',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          if (unauthorized) {
            return json({}, 401);
          }
          keys.add(request.headers['Idempotency-Key']);
          return json({
            'id': 'cart',
            'regionId': 'region',
            'version': 0,
            'productsTotalPiasters': 0,
            'items': [],
          });
        }),
      );
      await api.login(
        '+10000000000',
        'synthetic password',
        requiredRole: 'CUSTOMER',
      );
      final key = mutationKey();
      await api.createCart('region', key);
      await api.createCart('region', key);
      expect(keys, [key, key]);
      unauthorized = true;
      await expectLater(api.cart(), throwsA(isA<ApiException>()));
      expect(api.authenticated, false);
      api.close();
    },
  );

  test(
    'a region carries the middle of its boundary, or nothing without one',
    () {
      final dairut = Region.fromJson({
        'id': 'r1',
        'name': 'ديروط',
        'center': {'lat': 27.565, 'lng': 30.81},
      });
      expect(dairut.centerLat, 27.565);
      expect(dairut.centerLng, 30.81);
      final open = Region.fromJson({'id': 'r2', 'name': 'x', 'center': null});
      expect(open.centerLat, isNull);
      expect(Region.fromJson({'id': 'r3', 'name': 'y'}).centerLng, isNull);
    },
  );
}
