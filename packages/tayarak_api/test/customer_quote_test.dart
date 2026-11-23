import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

SandboxQuoteCommand command() => SandboxQuoteCommand(
  cartVersion: 4,
  vehicle: QuoteVehicle.motorcycle,
  destination: SyntheticQuoteDestination.first,
  goodsPiasters: 101,
  vendorCount: 30,
);
Json quote() => {
  'id': 'quote-1',
  'isSandbox': true,
  'isMock': true,
  'checkoutEnabled': false,
  'finalCheckoutAvailable': false,
  'currency': 'EGP',
  'vehicleType': 'MOTORCYCLE',
  'vendorCount': 30,
  'productsTotalPiasters': 101,
  'deliveryFeePiasters': 999,
  'grandTotalPiasters': 1100,
  'routeMeters': 5000,
  'routeSeconds': 600,
  'expiresAt': '2026-01-01T00:00:00.000Z',
};
Json capability() => {
  'isSandbox': true,
  'checkoutEnabled': false,
  'quoteEnabled': true,
  'providerMode': 'SYNTHETIC_ONLY',
  'cartVersion': 4,
  'configuredVehicles': ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR'],
};
http.Response reply(Object value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  test('preview capability strictly validates synthetic gates, versions and unique known vehicles', () {
    final parsed = SandboxQuoteCapabilities.fromJson(capability());
    expect(parsed.vehicles, QuoteVehicle.values);
    expect(parsed.enabled, isTrue);
    for (final change in <Json>[
      {'isSandbox': false},
      {'checkoutEnabled': true},
      {'quoteEnabled': 1},
      {'providerMode': 'LIVE'},
      {'cartVersion': null},
      {
        'configuredVehicles': ['CAR', 'CAR'],
      },
      {
        'configuredVehicles': ['DRONE'],
      },
      {'configuredVehicles': []},
      {'cartVersion': -1},
    ]) {
      expect(
        () => SandboxQuoteCapabilities.fromJson({...capability(), ...change}),
        throwsA(isA<ApiException>()),
      );
    }
    final disabled = SandboxQuoteCapabilities.fromJson({
      ...capability(),
      'quoteEnabled': false,
      'cartVersion': null,
      'configuredVehicles': [],
    });
    expect(disabled.enabled, isFalse);
  });
  test('server quote binds selected vehicle, unlimited branch count, exact integer money and expired UTC', () {
    final result = SandboxCustomerQuote.fromJson(quote(), command());
    expect(result.totalPiasters, 1100);
    expect(result.vendors, 30);
    expect(result.expired, isTrue);
    for (final change in <Json>[
      {'isMock': false},
      {'isSandbox': false},
      {'checkoutEnabled': true},
      {'finalCheckoutAvailable': true},
      {'currency': 'USD'},
      {'vendorCount': 3},
      {'vehicleType': 'CAR'},
      {'productsTotalPiasters': 102},
      {'grandTotalPiasters': 1099},
      {'grandTotalPiasters': 1100.0},
      {'routeMeters': -1},
      {'routeSeconds': 1.2},
      {'expiresAt': '2026-02-30T00:00:00.000Z'},
      {'expiresAt': '2026-01-01T02:00:00.000+02:00'},
      {'id': 'x\nprivate'},
    ]) {
      expect(
        () => SandboxCustomerQuote.fromJson({...quote(), ...change}, command()),
        throwsA(isA<ApiException>()),
      );
    }
  });
  test('one immutable preview command contains only consented fixture and no client pricing', () {
    final c = command();
    expect(c.body, {
      'cartVersion': 4,
      'vehicleType': 'MOTORCYCLE',
      'destinationText': 'نقطة تجريبية أ • عنوان مصطنع للتجربة فقط',
      'destinationLat': 27.008,
      'destinationLng': 31.008,
      'locationConsent': true,
    });
    expect(() => c.body['grandTotalPiasters'] = 1, throwsUnsupportedError);
    expect(c.key, isNot(command().key));
  });
  test(
    'authenticated API preview retries same key/body and parses exact response',
    () async {
      final requests = <http.Request>[];
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          if (r.url.path.endsWith('login')) {
            return reply({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (r.url.path.endsWith('me')) {
            return reply({
              'id': 'customer-1',
              'displayName': 'تجريبي',
              'role': 'CUSTOMER',
            });
          }
          requests.add(r);
          if (r.method == 'GET') return reply(capability());
          return reply(quote());
        }),
      );
      addTearDown(api.close);
      await api.login(
        '+19950000000000',
        'synthetic password',
        requiredRole: 'CUSTOMER',
      );
      final epoch = api.sessionRevision;
      expect((await api.sandboxQuoteCapabilities()).vehicles.length, 4);
      final c = command();
      await api.sandboxQuote(c);
      await api.sandboxQuote(c);
      expect(
        requests[0].url.path,
        '/api/customer/sandbox-journey/capabilities',
      );
      expect(requests[1].url.path, '/api/customer/sandbox-journey/quotes');
      expect(requests[1].headers['Idempotency-Key'], c.key);
      expect(requests[2].headers['Idempotency-Key'], c.key);
      expect(requests[1].body, requests[2].body);
      await api.logout();
      expect(api.sessionRevision, greaterThan(epoch));
    },
  );
}
