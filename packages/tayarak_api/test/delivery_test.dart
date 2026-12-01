import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';

const order = 'order-1', stamp = '2026-12-01T12:00:00.000Z';
Json markers() => {
  'isSandbox': true,
  'physicalDeliveryVerified': false,
  'realDeliveryEnabled': false,
  'financialMovement': false,
  'verifiedPayment': false,
  'refundGranted': false,
  'deliveryFeeRecognized': false,
  'commissionRecognized': false,
  'financiallyComplete': false,
  'providerRequestSent': false,
};
Json caps(String role, {bool writes = true, bool enabled = true}) => {
  'protocolVersion': 1,
  'isSandboxOnly': true,
  'role': role,
  'historyEnabled': enabled,
  'completionHistoryEnabled': enabled,
  'riderDeclarationEnabled': enabled && writes && role == 'RIDER',
  'customerCompletionEnabled': enabled && writes && role == 'CUSTOMER',
  'physicalDeliveryVerified': false,
  'realDeliveryEnabled': false,
  'financialMovement': false,
  'providerRequestSent': false,
};
Json event(int version, String role) => {
  ...markers(),
  'id': version == 1 ? 'decl-1' : 'ack-2',
  'orderId': order,
  'version': version,
  'kind': version == 1
      ? 'RIDER_DELIVERY_DECLARED'
      : 'CUSTOMER_DELIVERY_ACKNOWLEDGED',
  'occurredAt': stamp,
  'occurredAtCairo': '١ ديسمبر ٢ مساءً',
  'authoredByMe': version == 1 ? role == 'RIDER' : role == 'CUSTOMER',
  'statementOnly': true,
  'orderCompletionEnabled': false,
};
Json statements(int version, String role, {bool writes = true}) => {
  ...markers(),
  'protocolVersion': 1,
  'orderId': order,
  'statementOnly': true,
  'orderCompletionEnabled': false,
  'phase': ['EMPTY', 'DECLARED', 'ACKNOWLEDGED'][version],
  'version': version,
  'riderDeclaration': version > 0 ? event(1, role) : null,
  'customerAcknowledgement': version == 2 ? event(2, role) : null,
  'snapshot': {
    'deliveryVersion': version,
    'orderVersion': 8 + version,
    'routeVersion': 7,
    'riderOperationVersion': 14 + version,
  },
  'holds': version == 2
      ? ['ALREADY_ACKNOWLEDGED']
      : role == 'RIDER' && version == 1
      ? ['ALREADY_DECLARED']
      : [],
  'canDeclareHint': writes && role == 'RIDER' && version == 0,
  'canAcknowledgeHint': writes && role == 'CUSTOMER' && version == 1,
};
Json receipt(String role) => {
  ...markers(),
  'protocolVersion': 1,
  'id': 'complete-1',
  'orderId': order,
  'acknowledgementId': 'ack-2',
  'version': 1,
  'kind': 'SYNTHETIC_DELIVERY_COMPLETED',
  'occurredAt': stamp,
  'occurredAtCairo': '١ ديسمبر ٢ مساءً',
  'authoredByMe': role == 'CUSTOMER',
  'syntheticOperationallyComplete': true,
  'historicalReceipt': true,
};
Json completion(
  int version,
  String role, {
  bool done = false,
  bool writes = true,
}) => {
  ...markers(),
  'protocolVersion': 1,
  'orderId': order,
  'phase': done ? 'COMPLETED' : 'PENDING',
  'completion': done ? receipt(role) : null,
  'snapshot': done
      ? null
      : {
          'expectedCompletionVersion': 0,
          'expectedDeliveryVersion': version,
          'expectedOrderVersion': 8 + version,
          'expectedRouteVersion': 7,
          'expectedRiderOperationVersion': 14 + version,
          'expectedPolicyVersion': 1,
        },
  'holds': done
      ? ['ALREADY_COMPLETED']
      : version == 0
      ? ['RIDER_DECLARATION_REQUIRED']
      : [],
  'canCompleteHint': !done && writes && role == 'CUSTOMER' && version > 0,
};
Json targets(int count, {String? next}) => {
  'protocolVersion': 1,
  'isSandbox': true,
  'historyOnly': true,
  'physicalDeliveryVerified': false,
  'realDeliveryEnabled': false,
  'financialMovement': false,
  'providerRequestSent': false,
  'items': List.generate(
    count,
    (i) => {
      'orderId': 'order-$i',
      'vendorCount': 30,
      'recordedAt': stamp,
      'recordedAtCairo': '١ ديسمبر ٢ مساءً',
      'phase': 'COMPLETED',
    },
  ),
  'nextBefore': next,
};
http.Response reply(Object data, [int status = 200]) => http.Response(
  jsonEncode(data),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Future<TayarakApi> client(
  String role,
  FutureOr<http.Response> Function(http.Request) work,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      if (r.url.path.endsWith('/login')) {
        return reply({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (r.url.path.endsWith('/me')) {
        return reply({
          'id': 'actor-1',
          'displayName': 'حساب تجريبي',
          'role': role,
        });
      }
      if (r.url.path.endsWith('/logout')) return http.Response('', 204);
      return work(r);
    }),
  );
  addTearDown(api.close);
  await api.login(
    '+19950000000000',
    'synthetic test password',
    requiredRole: role,
  );
  return api;
}

Matcher status(int code) =>
    throwsA(isA<ApiException>().having((e) => e.status, 'status', code));

void main() {
  test('delivery contracts reject real effects forged actor authorship inconsistent phases non-UTC and stale-shaped snapshots', () {
    for (final role in ['RIDER', 'CUSTOMER']) {
      for (var v = 0; v <= 2; v++) {
        final value = DeliveryStatementsView.fromJson(
          statements(v, role),
          order,
          role,
        );
        expect(value.version, v);
      }
    }
    for (final change in <void Function(Json)>[
      (v) => v['physicalDeliveryVerified'] = true,
      (v) => v['financialMovement'] = true,
      (v) => v['statementOnly'] = false,
      (v) => v['orderCompletionEnabled'] = true,
      (v) => v['phase'] = 'COMPLETED',
      (v) => v['snapshot']['deliveryVersion'] = 0,
      (v) =>
          v['riderDeclaration']['occurredAt'] = '2026-12-01T14:00:00.000+02:00',
      (v) => v['riderDeclaration']['authoredByMe'] = true,
      (v) => v['snapshot']['orderVersion'] = 1.5,
      (v) => v['holds'] = ['UNKNOWN'],
    ]) {
      final raw = jsonObject(jsonDecode(jsonEncode(statements(1, 'CUSTOMER'))));
      change(raw);
      expect(
        () => DeliveryStatementsView.fromJson(raw, order, 'CUSTOMER'),
        status(502),
      );
    }
    expect(
      () => DeliveryCompletionReceipt.fromJson(
        {...receipt('CUSTOMER'), 'verifiedPayment': true},
        order,
        'CUSTOMER',
      ),
      status(502),
    );
    expect(
      () => DeliveryCompletionView.fromJson(
        {...completion(2, 'CUSTOMER', done: true), 'canCompleteHint': true},
        order,
        'CUSTOMER',
      ),
      status(502),
    );
  });
  test('capabilities and historical target pages are strict private bounded immutable read contracts', () {
    expect(
      DeliveryCapabilities.fromJson(
        caps('CUSTOMER'),
        'CUSTOMER',
      ).customerCompletionEnabled,
      true,
    );
    expect(
      () => DeliveryCapabilities.fromJson(caps('RIDER'), 'CUSTOMER'),
      status(502),
    );
    expect(
      () => DeliveryCapabilities.fromJson({
        ...caps('CUSTOMER'),
        'riderDeclarationEnabled': true,
      }, 'CUSTOMER'),
      status(502),
    );
    final page = DeliveryTargets.fromJson(targets(20, next: 'order-19'));
    expect(page.items.length, 20);
    expect(page.items.first.vendorCount, 30);
    expect(() => page.items.clear(), throwsUnsupportedError);
    for (final raw in [
      targets(21),
      targets(1, next: 'foreign'),
      {...targets(1), 'financialMovement': true},
      {
        ...targets(1),
        'items': [targets(1)['items'][0], targets(1)['items'][0]],
      },
    ]) {
      expect(() => DeliveryTargets.fromJson(raw), status(502));
    }
  });
  test('original Rider explicitly declares once from exact server versions without actor money route or recipient input', () async {
    var version = 0;
    final writes = <http.Request>[];
    final api = await client('RIDER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('RIDER'));
      }
      if (r.method == 'POST') {
        writes.add(r);
        version = 1;
        return reply(event(1, 'RIDER'));
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(version, 'RIDER')
            : statements(version, 'RIDER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await book.load();
    expect(book.canConfirm, true);
    await expectLater(book.confirm(false), status(400));
    expect(writes, isEmpty);
    final saved = await book.confirm(true);
    expect(saved, isA<DeliveryStatementEvent>());
    expect(writes.length, 1);
    expect(
      writes.single.url.path,
      '/api/rider/orders/order-1/sandbox-delivery-declaration',
    );
    expect(jsonDecode(writes.single.body), {
      'protocolVersion': 1,
      'expectedDeliveryVersion': 0,
      'expectedOrderVersion': 8,
      'expectedRouteVersion': 7,
      'expectedRiderOperationVersion': 14,
      'confirm': true,
    });
    expect(book.canConfirm, false);
    await book.load();
    expect(book.statements?.version, 1);
    expect(book.canConfirm, false);
    await expectLater(book.confirm(true), status(409));
  });
  test('customer completion uses the independent exact consent snapshot for both a pending or existing acknowledgement', () async {
    for (final version in [1, 2]) {
      final writes = <http.Request>[];
      final api = await client('CUSTOMER', (r) {
        if (r.url.path.endsWith('delivery-capabilities')) {
          return reply(caps('CUSTOMER'));
        }
        if (r.method == 'POST') {
          writes.add(r);
          return reply(receipt('CUSTOMER'));
        }
        return reply(
          r.url.path.endsWith('completion')
              ? completion(version, 'CUSTOMER')
              : statements(version, 'CUSTOMER'),
        );
      });
      final book = DeliveryBook(api, order);
      addTearDown(book.dispose);
      await book.load();
      expect(book.canConfirm, true);
      final saved = await book.confirm(true);
      expect(saved, isA<DeliveryCompletionReceipt>());
      expect(
        writes.single.url.path,
        '/api/customer/orders/order-1/sandbox-delivery-completion',
      );
      expect(jsonDecode(writes.single.body), {
        'protocolVersion': 1,
        ...completion(version, 'CUSTOMER')['snapshot'],
        'confirm': true,
      });
      expect(book.hasPending, false);
      expect(book.canConfirm, false);
    }
  });
  test('uncertain completion preserves exactly one body key and session and rejects refresh or a new confirmation until exact retry', () async {
    final writes = <http.Request>[];
    final api = await client('CUSTOMER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('CUSTOMER'));
      }
      if (r.method == 'POST') {
        writes.add(r);
        return writes.length == 1
            ? reply({'message': 'synthetic unavailable'}, 503)
            : reply(receipt('CUSTOMER'));
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(1, 'CUSTOMER')
            : statements(1, 'CUSTOMER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await book.load();
    await expectLater(book.confirm(true), status(503));
    expect(book.hasPending, true);
    expect(book.canConfirm, false);
    await expectLater(book.confirm(true), status(409));
    await expectLater(book.load(), status(409));
    await book.retry();
    expect(writes.length, 2);
    expect(writes[0].body, writes[1].body);
    expect(
      writes[0].headers['idempotency-key'],
      writes[1].headers['idempotency-key'],
    );
    expect(book.hasPending, false);
  });
  test('malformed successful completion stays uncertain and cannot publish invented payment or completion proof', () async {
    var calls = 0;
    final api = await client('CUSTOMER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('CUSTOMER'));
      }
      if (r.method == 'POST') {
        calls++;
        return reply({
          ...receipt('CUSTOMER'),
          'financiallyComplete': calls == 1,
        });
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(1, 'CUSTOMER')
            : statements(1, 'CUSTOMER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await book.load();
    await expectLater(book.confirm(true), status(502));
    expect(book.hasPending, true);
    expect(book.receipt, null);
    await book.retry();
    expect(book.receipt, isA<DeliveryCompletionReceipt>());
  });
  test('definitive conflict clears the uncertain command and requires fresh reads before any next write', () async {
    var writes = 0;
    final api = await client('CUSTOMER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('CUSTOMER'));
      }
      if (r.method == 'POST') {
        writes++;
        return reply({'message': 'synthetic conflict'}, 409);
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(1, 'CUSTOMER')
            : statements(1, 'CUSTOMER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await book.load();
    await expectLater(book.confirm(true), status(409));
    expect(book.hasPending, false);
    expect(book.canConfirm, false);
    await expectLater(book.retry(), status(409));
    expect(writes, 1);
  });
  test('logout and same-account reauthentication dispose private state and cannot revive an in-flight completion', () async {
    final started = Completer<void>(), release = Completer<http.Response>();
    final api = await client('CUSTOMER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('CUSTOMER'));
      }
      if (r.method == 'POST') {
        started.complete();
        return release.future;
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(1, 'CUSTOMER')
            : statements(1, 'CUSTOMER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await book.load();
    final pending = book.confirm(true);
    final checked = expectLater(pending, status(401));
    await started.future;
    await api.logout();
    await api.login(
      '+19950000000000',
      'synthetic test password',
      requiredRole: 'CUSTOMER',
    );
    release.complete(reply(receipt('CUSTOMER')));
    await checked;
    expect(book.active, false);
    expect(book.statements, null);
    expect(book.completion, null);
    expect(book.receipt, null);
    expect(book.hasPending, false);
  });
  test('disposing a page clears a late successful receipt without authorizing a fresh write', () async {
    final started = Completer<void>(), release = Completer<http.Response>();
    final api = await client('RIDER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('RIDER'));
      }
      if (r.method == 'POST') {
        started.complete();
        return release.future;
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(0, 'RIDER')
            : statements(0, 'RIDER'),
      );
    });
    final book = DeliveryBook(api, order);
    await book.load();
    final pending = book.confirm(true),
        checked = expectLater(pending, status(401));
    await started.future;
    book.dispose();
    release.complete(reply(event(1, 'RIDER')));
    await checked;
    expect(book.receipt, null);
    expect(book.hasPending, false);
  });
  test('cross-read state changes and historical regressions withhold actions instead of combining incompatible snapshots', () async {
    var version = 0, mismatch = true;
    final api = await client('RIDER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('RIDER'));
      }
      if (r.method == 'POST') {
        version = 1;
        return reply(event(1, 'RIDER'));
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(mismatch ? 1 : version, 'RIDER')
            : statements(version, 'RIDER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await expectLater(book.load(), status(409));
    expect(book.canConfirm, false);
    mismatch = false;
    await book.load();
    await book.confirm(true);
    version = 0;
    await expectLater(book.load(), status(502));
    expect(book.canConfirm, false);
  });
  test('closed capability hints prevent a command even if a stale order response suggests a write', () async {
    var writes = 0;
    final api = await client('CUSTOMER', (r) {
      if (r.url.path.endsWith('delivery-capabilities')) {
        return reply(caps('CUSTOMER', writes: false));
      }
      if (r.method == 'POST') {
        writes++;
        return reply(receipt('CUSTOMER'));
      }
      return reply(
        r.url.path.endsWith('completion')
            ? completion(1, 'CUSTOMER')
            : statements(1, 'CUSTOMER'),
      );
    });
    final book = DeliveryBook(api, order);
    addTearDown(book.dispose);
    await book.load();
    expect(book.readOnly, true);
    expect(book.canConfirm, false);
    await expectLater(book.confirm(true), status(409));
    expect(writes, 0);
  });
  test('historical discovery exposes only the fixed Rider GET audience and rejects client-supplied actor or malformed cursors', () async {
    final requests = <http.Request>[];
    final rider = await client('RIDER', (r) {
      requests.add(r);
      return reply(targets(0));
    });
    expect(
      (await rider.deliveryHistoryTargets(before: 'order-19')).items,
      isEmpty,
    );
    expect(requests.single.method, 'GET');
    expect(requests.single.url.path, '/api/rider/delivery-history-targets');
    expect(requests.single.url.queryParameters, {'before': 'order-19'});
    await expectLater(
      rider.deliveryHistoryTargets(before: 'bad/cursor'),
      status(502),
    );
    final customer = await client(
      'CUSTOMER',
      (_) => throw StateError('No request allowed'),
    );
    await expectLater(customer.deliveryHistoryTargets(), status(403));
  });
}
