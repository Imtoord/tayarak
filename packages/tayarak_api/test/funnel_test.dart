import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

/// Order funnel events (F13.13): fire-and-forget, at most once per step and shop, never an error to the screen.
Future<(TayarakApi, List<Map<String, Object?>>)> signedIn({
  String role = 'CUSTOMER',
  int status = 204,
  bool offline = false,
}) async {
  final sent = <Map<String, Object?>>[];
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return http.Response(
          jsonEncode({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          }),
          200,
        );
      }
      if (request.url.path.endsWith('auth/me')) {
        return http.Response(
          jsonEncode({'id': 'me', 'role': role, 'displayName': 'Synthetic'}),
          200,
        );
      }
      expect(request.url.path, '/api/funnel/events');
      expect(request.method, 'POST');
      if (offline) throw http.ClientException('offline');
      sent.add(jsonDecode(request.body) as Map<String, Object?>);
      return http.Response('', status);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return (api, sent);
}

void main() {
  test('sends each step once per shop, and checkout without a shop', () async {
    final (api, sent) = await signedIn();
    await api.funnelEvent(FunnelStep.shopViewed, branchId: 'b1');
    await api.funnelEvent(FunnelStep.shopViewed, branchId: 'b1');
    await api.funnelEvent(FunnelStep.shopViewed, branchId: 'b2');
    await api.funnelEvent(FunnelStep.cartAdded, branchId: 'b1');
    await api.funnelEvent(FunnelStep.checkoutOpened);
    await api.funnelEvent(FunnelStep.checkoutOpened);
    expect(sent, [
      {'step': 'SHOP_VIEWED', 'branchId': 'b1'},
      {'step': 'SHOP_VIEWED', 'branchId': 'b2'},
      {'step': 'CART_ADDED', 'branchId': 'b1'},
      {'step': 'CHECKOUT_OPENED'},
    ]);
    // Nothing that names the phone or the session.
    for (final body in sent) {
      expect(body.keys.toSet().difference({'step', 'branchId'}), isEmpty);
    }
  });

  test(
    'never throws: a refused or offline send is dropped, not queued',
    () async {
      final (refused, sent) = await signedIn(status: 503);
      await expectLater(
        refused.funnelEvent(FunnelStep.shopViewed, branchId: 'b1'),
        completes,
      );
      // Dropped, so the next real visit may send it again.
      await refused.funnelEvent(FunnelStep.shopViewed, branchId: 'b1');
      expect(sent.length, 2);
      final (offline, none) = await signedIn(offline: true);
      await expectLater(
        offline.funnelEvent(FunnelStep.cartAdded, branchId: 'b1'),
        completes,
      );
      expect(none, isEmpty);
    },
  );

  test('sends nothing while signed out or for staff', () async {
    final out = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((_) async => fail('no request while signed out')),
    );
    await out.funnelEvent(FunnelStep.shopViewed, branchId: 'b1');
    final (staff, sent) = await signedIn(role: 'ADMIN');
    await staff.funnelEvent(FunnelStep.shopViewed, branchId: 'b1');
    expect(sent, isEmpty);
  });
}
