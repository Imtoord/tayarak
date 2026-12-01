import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/rider_custody_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';

const vendor = 'vendor-1', stamp = '2026-11-24T06:00:00.000Z';
Json markers() => {
  'isSandbox': true,
  'realCustodyEnabled': false,
  'financialMovement': false,
  'providerRequestSent': false,
  'refundGranted': false,
  'financiallyComplete': false,
};
Json caps([Json extra = const {}]) => {
  'protocolVersion': 1,
  'isSandboxOnly': true,
  'role': 'RIDER',
  'historyEnabled': true,
  'merchantDeclarationEnabled': false,
  'riderAcknowledgementEnabled': true,
  'realCustodyEnabled': false,
  'financialMovement': false,
  'providerRequestSent': false,
  ...extra,
};
Json history([int version = 1, Json ops = const {}]) => {
  ...markers(),
  'protocolVersion': 1,
  'historyOnly': true,
  'acknowledgementEnabled': false,
  'vendorOrderId': vendor,
  'orderId': 'order-1',
  'snapshotAt': stamp,
  'snapshotAtCairo': '٢٤ نوفمبر ٨ صباحًا',
  'custody': {
    'version': version,
    'phase': ['EMPTY', 'DECLARED', 'ACKNOWLEDGED'][version],
    'declarationId': version > 0 ? 'decl-1' : null,
    'acknowledgementId': version == 2 ? 'ack-1' : null,
    'reportedCustodian': version == 2 ? 'RIDER' : 'UNKNOWN',
    'syntheticPickupRecorded': version == 2,
    'events': [
      if (version > 0)
        {
          'id': 'decl-1',
          'version': 1,
          'kind': 'MERCHANT_DECLARED',
          'occurredAt': stamp,
          'occurredAtCairo': '٢٤ نوفمبر ٨ صباحًا',
          'authoredByMe': false,
        },
      if (version == 2)
        {
          'id': 'ack-1',
          'version': 2,
          'kind': 'RIDER_ACKNOWLEDGED',
          'occurredAt': stamp,
          'occurredAtCairo': '٢٤ نوفمبر ٨ صباحًا',
          'authoredByMe': true,
        },
    ],
  },
  'operations': {
    'vendorStatus': version == 2 ? 'PICKED_UP' : 'READY',
    'masterStatus': 'PICKING_UP',
    'wholeCancellationRequested': false,
    'routeFrozen': false,
    ...ops,
  },
};
Json snapshot() => {
  ...markers(),
  'protocolVersion': 1,
  'vendorOrderId': vendor,
  'freshServerRouteProjectionRequired': true,
  'canAcknowledgeHint': true,
  'snapshot': {
    'expectedCustodyVersion': 1,
    'expectedVendorVersion': 4,
    'expectedRouteVersion': 7,
    'expectedPolicyVersion': 1,
    'expectedRiderOperationVersion': 3,
  },
};
Json receipt([Json extra = const {}]) => {
  ...markers(),
  'id': 'ack-1',
  'vendorOrderId': vendor,
  'protocolVersion': 1,
  'version': 2,
  'kind': 'RIDER_ACKNOWLEDGED',
  'occurredAt': stamp,
  'occurredAtCairo': '٢٤ نوفمبر ٨ صباحًا',
  'declarationId': 'decl-1',
  'syntheticPickupRecorded': true,
  'reportedCustodian': 'RIDER',
  'historicalReceipt': true,
  'vendorVersionAfter': 5,
  'routeVersionAfter': 8,
  ...extra,
};
http.Response reply(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
http.Response? auth(http.Request r) {
  if (r.url.path.endsWith('login')) {
    return reply({
      'accessToken': 'A' * 43,
      'expiresAt': DateTime.now()
          .add(const Duration(hours: 1))
          .toIso8601String(),
    });
  }
  if (r.url.path.endsWith('/me')) {
    return reply({
      'id': 'rider-1',
      'displayName': 'مندوب التجربة',
      'role': 'RIDER',
    });
  }
  if (r.url.path.endsWith('logout')) {
    return http.Response('', 204);
  }
  return null;
}

Future<void> login(TayarakApi api) => api.login(
  '+19950000000000',
  'synthetic test password',
  requiredRole: 'RIDER',
);
Future<TayarakApi> client(
  FutureOr<http.Response> Function(http.Request) handler,
) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async => auth(r) ?? await handler(r)),
  );
  await login(api);
  addTearDown(api.close);
  return api;
}

Matcher status(int code) =>
    throwsA(isA<ApiException>().having((e) => e.status, 'status', code));
Json recordedPage([Json extra = const {}]) => {
  ...markers(),
  'protocolVersion': 1,
  'historyOnly': true,
  'acknowledgementEnabled': false,
  'paymentInstructions': false,
  'items': [
    {
      'vendorOrderId': vendor,
      'merchantName': 'محل قديم',
      'branchLabel': 'فرع قديم',
      'isSandbox': true,
    },
  ],
  'nextBefore': null,
  ...extra,
};
void main() {
  test('completed vendor history retains pickup evidence without reopening acknowledgement', () async {
    final api = await client(
      (r) => reply(
        history(2, {'vendorStatus': 'DELIVERED', 'masterStatus': 'DELIVERED'}),
      ),
    );
    final value = await api.custodyHistory(vendor);
    expect(value.vendorStatus, 'DELIVERED');
    expect(value.masterStatus, 'DELIVERED');
    expect(value.version, 2);
  });
  Widget app(Widget child) => MaterialApp(
    locale: const Locale('ar'),
    supportedLocales: const [Locale('ar')],
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    theme: ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFFE60012)),
      fontFamily: 'Cairo',
    ),
    home: child,
  );
  void viewport(WidgetTester t) {
    t.view.physicalSize = const Size(360, 1100);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
  }

  test('recorded discovery strictly rejects action markers and parses only bounded historical target pages', () async {
    Json extra = {};
    final api = await client((r) {
      expect(r.method, 'GET');
      expect(r.url.path.endsWith('rider/custody-history-targets'), true);
      return reply(recordedPage(extra));
    });
    for (final value in <Json>[
      {'protocolVersion': 2},
      {'historyOnly': false},
      {'acknowledgementEnabled': true},
      {'realCustodyEnabled': true},
      {'financialMovement': true},
      {'providerRequestSent': true},
      {'paymentInstructions': true},
    ]) {
      extra = value;
      await expectLater(api.recordedCustodyTargets(), status(502));
    }
    extra = {};
    expect((await api.recordedCustodyTargets()).items.single.vendor, vendor);
    await expectLater(
      api.recordedCustodyTargets(before: '../foreign'),
      status(502),
    );
  });
  test('historical book cannot load command prerequisites or confirm or retry even when current capabilities permit ACK', () async {
    final paths = <String>[];
    final api = await client((r) {
      paths.add(r.url.path);
      expect(r.method, 'GET');
      if (r.url.path.endsWith('custody-capabilities')) return reply(caps());
      expect(r.url.path.endsWith('sandbox-custody'), true);
      return reply(history());
    });
    final book = RiderCustodyBook(api, vendor, historyOnly: true);
    addTearDown(book.dispose);
    await book.load();
    expect(book.history!.phase, 'DECLARED');
    expect(book.canConfirm, false);
    await expectLater(book.confirm(true), status(409));
    await expectLater(book.retry(), status(409));
    await book.refreshHistory();
    expect(book.canConfirm, false);
    expect(book.hasPending, false);
    expect(
      paths.any((p) => p.contains('sandbox-pickup-acknowledgement')),
      false,
    );
  });
  testWidgets(
    'historical picker loads thirty branches and opens a strictly read-only detail without route hints',
    (t) async {
      viewport(t);
      var pages = 0;
      final api = await client((r) {
        expect(r.method, 'GET');
        if (r.url.path.endsWith('custody-capabilities')) return reply(caps());
        if (r.url.path.endsWith('custody-history-targets')) {
          pages++;
          final more = r.url.queryParameters['before'];
          return reply(
            recordedPage({
              'items': [
                for (
                  var i = more == null ? 0 : 20;
                  i < (more == null ? 20 : 30);
                  i++
                )
                  {
                    'vendorOrderId': 'old-$i',
                    'merchantName': 'سجل $i',
                    'branchLabel': 'فرع $i',
                    'isSandbox': true,
                  },
              ],
              'nextBefore': more == null ? 'old-19' : null,
            }),
          );
        }
        expect(r.url.path.endsWith('sandbox-custody'), true);
        return reply({
          ...history(),
          'vendorOrderId': r.url.pathSegments[r.url.pathSegments.length - 2],
        });
      });
      await t.pumpWidget(
        app(
          RiderCustodyScreen(
            api: api,
            historyOnly: true,
            preferredVendor: 'old-29',
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(pages, 1);
      expect(find.textContaining('المحطة التالية'), findsNothing);
      await t.scrollUntilVisible(find.text('تحميل فروع أكتر'), 600);
      await t.tap(find.text('تحميل فروع أكتر'));
      await t.pumpAndSettle();
      expect(pages, 2);
      await t.scrollUntilVisible(find.text('سجل 29'), 600);
      await t.tap(find.text('سجل 29'));
      await t.pumpAndSettle();
      expect(find.text('سجل 29 • فرع 29'), findsOneWidget);
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(find.text('تأكيد استلام الفرع • تجريبي'), findsNothing);
      expect(find.textContaining('عرض تاريخي فقط'), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'late historical target response after logout cannot repopulate private labels',
    (t) async {
      viewport(t);
      final pending = Completer<http.Response>();
      var requested = false;
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) return reply(caps());
        expect(r.url.path.endsWith('custody-history-targets'), true);
        requested = true;
        return pending.future;
      });
      await t.pumpWidget(app(RiderCustodyScreen(api: api, historyOnly: true)));
      await t.pump();
      await t.pump();
      expect(requested, true);
      await api.logout();
      pending.complete(reply(recordedPage()));
      await t.pumpAndSettle();
      expect(find.text('محل قديم'), findsNothing);
      expect(find.byType(ListTile), findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'recorded branch loses the stale next-stop hint and repeated branch names are not doubled',
    (t) async {
      viewport(t);
      var committed = false, writes = 0;
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        if (r.url.path.endsWith('finance/rider/arrangements')) {
          return reply({
            'items': [
              {
                'vendorOrderId': vendor,
                'merchantName': 'محل تجربة',
                'branchLabel': 'محل تجربة',
                'isSandbox': true,
              },
            ],
            'nextBefore': null,
            'isSandbox': true,
            'paymentInstructions': false,
          });
        }
        if (r.method == 'POST') {
          writes++;
          committed = true;
          return reply(receipt(), 201);
        }
        return reply(
          r.url.path.endsWith('sandbox-custody')
              ? history(committed ? 2 : 1)
              : snapshot(),
        );
      });
      await t.pumpWidget(
        app(RiderCustodyScreen(api: api, preferredVendor: vendor)),
      );
      await t.pumpAndSettle();
      expect(find.text('المحطة التالية حسب آخر مسار'), findsOneWidget);
      await t.tap(find.text('محل تجربة'));
      await t.pumpAndSettle();
      expect(find.text('محل تجربة • محل تجربة'), findsNothing);
      await t.ensureVisible(find.byType(CheckboxListTile));
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      final submit = find.text('تأكيد استلام الفرع • تجريبي');
      await t.ensureVisible(submit);
      await t.tap(submit);
      await t.pumpAndSettle();
      expect(writes, 1);
      await t.tap(find.byTooltip('رجوع'));
      await t.pumpAndSettle();
      expect(find.text('محل تجربة'), findsOneWidget);
      expect(find.textContaining('المحطة التالية حسب آخر مسار'), findsNothing);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'RTL detail requires explicit consent and shows historical Cairo success without another action',
    (t) async {
      viewport(t);
      var committed = false, writes = 0;
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        if (r.method == 'POST') {
          writes++;
          committed = true;
          return reply(receipt(), 201);
        }
        return reply(
          r.url.path.endsWith('sandbox-custody')
              ? history(committed ? 2 : 1)
              : snapshot(),
        );
      });
      await t.pumpWidget(
        app(
          RiderPickupDetail(
            api: api,
            vendor: vendor,
            label: 'المحل • فرع ديروط',
          ),
        ),
      );
      await t.pumpAndSettle();
      final button = find.widgetWithText(
        FilledButton,
        'تأكيد استلام الفرع • تجريبي',
      );
      await t.ensureVisible(button);
      expect(t.widget<FilledButton>(button).onPressed, isNull);
      expect(writes, 0);
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      await t.ensureVisible(button);
      await t.tap(button);
      await t.pumpAndSettle();
      expect(writes, 1);
      expect(find.text('تأكيد استلام المندوب اتسجّل تجريبيًا'), findsOneWidget);
      expect(find.textContaining('توقيت القاهرة'), findsWidgets);
      expect(button, findsNothing);
      expect(
        Directionality.of(t.element(find.text('المحل • فرع ديروط'))),
        TextDirection.rtl,
      );
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'uncertain detail offers exact retry and positive history clears retry without another write',
    (t) async {
      viewport(t);
      var committed = false, writes = 0;
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        if (r.method == 'POST') {
          writes++;
          committed = true;
          return reply({}, 503);
        }
        return reply(
          r.url.path.endsWith('sandbox-custody')
              ? history(committed ? 2 : 1)
              : snapshot(),
        );
      });
      await t.pumpWidget(
        app(RiderPickupDetail(api: api, vendor: vendor, label: 'فرع التجربة')),
      );
      await t.pumpAndSettle();
      await t.ensureVisible(find.byType(CheckboxListTile));
      await t.tap(find.byType(CheckboxListTile));
      await t.pumpAndSettle();
      final button = find.text('تأكيد استلام الفرع • تجريبي');
      await t.ensureVisible(button);
      await t.tap(button);
      await t.pumpAndSettle();
      expect(find.text('إعادة نفس الطلب المحفوظ'), findsOneWidget);
      final read = find.text('مراجعة السجل بدون تأكيد جديد');
      await t.ensureVisible(read);
      await t.tap(read);
      await t.pumpAndSettle();
      expect(writes, 1);
      expect(find.text('إعادة نفس الطلب المحفوظ'), findsNothing);
      expect(find.text('تأكيد استلام المندوب اتسجّل تجريبيًا'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'frozen read-only history never renders confirmation and session change removes private labels',
    (t) async {
      viewport(t);
      final api = await client(
        (r) => reply(
          r.url.path.endsWith('custody-capabilities')
              ? caps()
              : history(1, {
                  'routeFrozen': true,
                  'wholeCancellationRequested': true,
                }),
        ),
      );
      await t.pumpWidget(
        app(RiderPickupDetail(api: api, vendor: vendor, label: 'فرع خاص')),
      );
      await t.pumpAndSettle();
      expect(find.byType(CheckboxListTile), findsNothing);
      expect(
        find.textContaining('طلب الإلغاء أو تجميد المسار'),
        findsOneWidget,
      );
      await login(api);
      await t.pump(const Duration(seconds: 1));
      expect(find.text('فرع خاص'), findsNothing);
      expect(find.textContaining('الجلسة اتغيّرت'), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'public capability off never requests branch labels or prepares writes',
    (t) async {
      viewport(t);
      var calls = 0;
      final api = await client((r) {
        calls++;
        expect(r.url.path.endsWith('custody-capabilities'), true);
        return reply(
          caps({'historyEnabled': false, 'riderAcknowledgementEnabled': false}),
        );
      });
      await t.pumpWidget(app(RiderCustodyScreen(api: api)));
      await t.pumpAndSettle();
      expect(calls, 1);
      expect(
        find.text('سجل الاستلام التجريبي غير متاح للحساب ده حاليًا.'),
        findsOneWidget,
      );
      expect(find.byType(ListTile), findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'branch list explicitly loads thirty vendors and never silently selects another route head',
    (t) async {
      viewport(t);
      var pages = 0;
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        pages++;
        expect(r.method, 'GET');
        final more = r.url.queryParameters['before'];
        return reply({
          'items': [
            for (
              var i = more == null ? 0 : 20;
              i < (more == null ? 20 : 30);
              i++
            )
              {
                'vendorOrderId': 'vendor-$i',
                'merchantName': 'محل $i',
                'branchLabel': 'فرع $i',
                'isSandbox': true,
              },
          ],
          'nextBefore': more == null ? 'cursor-20' : null,
          'isSandbox': true,
          'paymentInstructions': false,
        });
      });
      await t.pumpWidget(
        app(RiderCustodyScreen(api: api, preferredVendor: 'vendor-29')),
      );
      await t.pumpAndSettle();
      expect(pages, 1);
      expect(find.textContaining('فرع المحطة التالية مش ظاهر'), findsOneWidget);
      await t.scrollUntilVisible(find.text('تحميل فروع أكتر'), 600);
      await t.tap(find.text('تحميل فروع أكتر'));
      await t.pumpAndSettle();
      expect(pages, 2);
      await t.scrollUntilVisible(find.text('محل 29'), 600);
      expect(find.text('فرع 29 • المحطة التالية حسب آخر مسار'), findsOneWidget);
      expect(find.text('تحميل فروع أكتر'), findsNothing);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    },
  );
  test(
    'strict role-specific default-off capabilities and synthetic markers',
    () {
      expect(
        CustodyCapabilities.fromJson(
          caps({'historyEnabled': false, 'riderAcknowledgementEnabled': false}),
          'RIDER',
        ).historyEnabled,
        false,
      );
      for (final bad in <Json>[
        {'role': 'MERCHANT'},
        {'historyEnabled': false},
        {'financialMovement': true},
        {'isSandboxOnly': false},
        {'merchantDeclarationEnabled': true},
        {'riderAcknowledgementEnabled': 'true'},
      ]) {
        expect(
          () => CustodyCapabilities.fromJson(caps(bad), 'RIDER'),
          status(502),
        );
      }
    },
  );
  test('history validates immutable event chain and displays server Cairo alongside UTC', () {
    for (var v = 0; v <= 2; v++) {
      final h = CustodyHistory.fromJson(history(v), vendor, 'RIDER');
      expect(h.version, v);
      expect(h.snapshotAt.isUtc, true);
      expect(h.snapshotAtCairo, contains('نوفمبر'));
    }
    for (final change in <void Function(Json)>[
      (v) => v['vendorOrderId'] = 'other',
      (v) => v['financialMovement'] = true,
      (v) => v['custody']['events'][0]['authoredByMe'] = true,
      (v) => v['custody']['events'][1]['id'] = 'decl-1',
      (v) =>
          v['custody']['events'][1]['occurredAt'] = '2026-11-23T06:00:00.000Z',
      (v) => v['custody']['declarationId'] = 'wrong',
      (v) => v['operations']['masterStatus'] = 'UNKNOWN',
    ]) {
      final h = history(2);
      change(h);
      expect(() => CustodyHistory.fromJson(h, vendor, 'RIDER'), status(502));
    }
  });
  test('consent and fresh server snapshot required; command contains no client money or route', () async {
    var writes = 0, committed = false;
    final api = await client((r) {
      if (r.url.path.endsWith('custody-capabilities')) {
        return reply(caps());
      }
      if (r.method == 'POST') {
        writes++;
        expect(jsonDecode(r.body), {
          'protocolVersion': 1,
          'expectedCustodyVersion': 1,
          'expectedVendorVersion': 4,
          'expectedRouteVersion': 7,
          'expectedPolicyVersion': 1,
          'expectedRiderOperationVersion': 3,
          'confirm': true,
        });
        expect(r.headers['Idempotency-Key'], isNotEmpty);
        committed = true;
        return reply(receipt(), 201);
      }
      return reply(
        r.url.path.endsWith('sandbox-custody')
            ? history(committed ? 2 : 1)
            : snapshot(),
      );
    });
    final book = RiderCustodyBook(api, vendor);
    addTearDown(book.dispose);
    await expectLater(book.confirm(true), status(409));
    await book.load();
    await expectLater(book.confirm(false), status(409));
    expect(writes, 0);
    await book.confirm(true);
    expect(writes, 1);
    expect(book.history!.phase, 'ACKNOWLEDGED');
    expect(book.canConfirm, false);
    expect(book.hasPending, false);
    await expectLater(book.retry(), status(409));
  });
  test('uncertain committed request retries byte-identically with one idempotency key', () async {
    final posts = <http.Request>[];
    var committed = false;
    final api = await client((r) {
      if (r.url.path.endsWith('custody-capabilities')) {
        return reply(caps());
      }
      if (r.method == 'POST') {
        posts.add(r);
        committed = true;
        return posts.length == 1 ? reply({}, 503) : reply(receipt(), 201);
      }
      return reply(
        r.url.path.endsWith('sandbox-custody')
            ? history(committed ? 2 : 1)
            : snapshot(),
      );
    });
    final b = RiderCustodyBook(api, vendor);
    addTearDown(b.dispose);
    await b.load();
    await expectLater(b.confirm(true), status(503));
    expect(b.hasPending, true);
    expect(b.canConfirm, false);
    await expectLater(b.load(), status(409));
    await b.retry();
    expect(posts.length, 2);
    expect(posts[1].body, posts[0].body);
    expect(
      posts[1].headers['Idempotency-Key'],
      posts[0].headers['Idempotency-Key'],
    );
    expect(b.hasPending, false);
  });
  test(
    'positive history resolves uncertain write without any automatic retry',
    () async {
      var writes = 0, committed = false;
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        if (r.method == 'POST') {
          writes++;
          committed = true;
          throw http.ClientException('offline');
        }
        return reply(
          r.url.path.endsWith('sandbox-custody')
              ? history(committed ? 2 : 1)
              : snapshot(),
        );
      });
      final b = RiderCustodyBook(api, vendor);
      addTearDown(b.dispose);
      await b.load();
      await expectLater(b.confirm(true), status(0));
      await b.refreshHistory();
      expect(writes, 1);
      expect(b.hasPending, false);
      expect(b.history!.version, 2);
      await expectLater(b.retry(), status(409));
    },
  );
  test('known commit followed by read failure retains receipt and never offers another write', () async {
    var committed = false;
    final api = await client((r) {
      if (r.url.path.endsWith('custody-capabilities')) {
        return reply(caps());
      }
      if (r.method == 'POST') {
        committed = true;
        return reply(receipt(), 201);
      }
      if (r.url.path.endsWith('sandbox-custody')) {
        return committed ? reply({}, 503) : reply(history());
      }
      return reply(snapshot());
    });
    final b = RiderCustodyBook(api, vendor);
    addTearDown(b.dispose);
    await b.load();
    final value = await b.confirm(true);
    expect(value.id, 'ack-1');
    expect(b.receipt?.id, 'ack-1');
    expect(b.hold, isNotNull);
    expect(b.hasPending, false);
    expect(b.canConfirm, false);
    await expectLater(b.retry(), status(409));
  });
  for (final code in [400, 409, 401, 403, 404]) {
    test(
      'definitive $code clears pending and private reads without claiming rollback',
      () async {
        final api = await client((r) {
          if (r.url.path.endsWith('custody-capabilities')) {
            return reply(caps());
          }
          if (r.method == 'POST') {
            return reply({}, code);
          }
          return reply(
            r.url.path.endsWith('sandbox-custody') ? history() : snapshot(),
          );
        });
        final b = RiderCustodyBook(api, vendor);
        addTearDown(b.dispose);
        await b.load();
        await expectLater(b.confirm(true), status(code));
        expect(b.hasPending, false);
        expect(b.history, isNull);
        expect(b.receipt, isNull);
      },
    );
  }
  for (final badReceipt in <Json>[
    {'declarationId': 'other'},
    {'id': 'decl-1'},
    {'financialMovement': true},
    {'vendorVersionAfter': 4},
  ]) {
    test(
      'malformed successful receipt $badReceipt preserves uncertain command until exact replay',
      () async {
        var writes = 0;
        final api = await client((r) {
          if (r.url.path.endsWith('custody-capabilities')) {
            return reply(caps());
          }
          if (r.method == 'POST') {
            writes++;
            return reply(receipt(writes == 1 ? badReceipt : {}), 201);
          }
          return reply(
            r.url.path.endsWith('sandbox-custody')
                ? history(writes > 1 ? 2 : 1)
                : snapshot(),
          );
        });
        final b = RiderCustodyBook(api, vendor);
        addTearDown(b.dispose);
        await b.load();
        await expectLater(b.confirm(true), status(502));
        expect(b.hasPending, true);
        await b.retry();
        expect(writes, 2);
      },
    );
  }
  for (final ops in <Json>[
    {'wholeCancellationRequested': true},
    {'routeFrozen': true},
    {'vendorStatus': 'PREPARING'},
    {'masterStatus': 'DELIVERED'},
  ]) {
    test(
      'known blocked operation $ops never prepares or enables confirmation',
      () async {
        var prepared = 0;
        final api = await client((r) {
          if (r.url.path.endsWith('custody-capabilities')) {
            return reply(caps());
          }
          if (r.url.path.endsWith('sandbox-custody')) {
            return reply(history(1, ops));
          }
          prepared++;
          return reply(snapshot());
        });
        final b = RiderCustodyBook(api, vendor);
        addTearDown(b.dispose);
        await b.load();
        expect(prepared, 0);
        expect(b.canConfirm, false);
        expect(b.hold, isNotNull);
      },
    );
  }
  test(
    'same actor re-login invalidates all private reads and pending command',
    () async {
      var calls = 0;
      final api = await client((r) {
        calls++;
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        if (r.method == 'POST') {
          return reply({}, 503);
        }
        return reply(
          r.url.path.endsWith('sandbox-custody') ? history() : snapshot(),
        );
      });
      final b = RiderCustodyBook(api, vendor);
      addTearDown(b.dispose);
      await b.load();
      await expectLater(b.confirm(true), status(503));
      await login(api);
      final previous = calls;
      expect(b.active, false);
      expect(b.hasPending, false);
      expect(b.history, isNull);
      await expectLater(b.retry(), status(401));
      expect(calls, previous);
    },
  );
  test('dispose while confirmation is in flight prevents publication and a second command', () async {
    final waiting = Completer<http.Response>();
    var writes = 0;
    final api = await client((r) {
      if (r.url.path.endsWith('custody-capabilities')) {
        return reply(caps());
      }
      if (r.method == 'POST') {
        writes++;
        return waiting.future;
      }
      return reply(
        r.url.path.endsWith('sandbox-custody') ? history() : snapshot(),
      );
    });
    final b = RiderCustodyBook(api, vendor);
    await b.load();
    final first = b.confirm(true);
    await Future<void>.delayed(Duration.zero);
    await expectLater(b.confirm(true), status(409));
    b.dispose();
    waiting.complete(reply(receipt(), 201));
    await expectLater(first, status(401));
    expect(writes, 1);
    expect(b.receipt, isNull);
  });
  test(
    'history cannot rewind or replace immutable declaration after a read',
    () async {
      var current = history();
      final api = await client((r) {
        if (r.url.path.endsWith('custody-capabilities')) {
          return reply(caps());
        }
        return reply(
          r.url.path.endsWith('sandbox-custody') ? current : snapshot(),
        );
      });
      final b = RiderCustodyBook(api, vendor);
      addTearDown(b.dispose);
      await b.load();
      current = history(0);
      await expectLater(b.refreshHistory(), status(502));
      current = history();
      current['custody']['declarationId'] = 'decl-other';
      current['custody']['events'][0]['id'] = 'decl-other';
      await expectLater(b.refreshHistory(), status(502));
      expect(b.history, isNull);
    },
  );
  test('thirty accepted branch labels paginate explicitly with no write or vendor cap', () async {
    final api = await client((r) {
      expect(r.method, 'GET');
      expect(r.url.path.endsWith('finance/rider/arrangements'), true);
      final more = r.url.queryParameters['before'];
      expect(more, anyOf(isNull, 'cursor-20'));
      return reply({
        'items': [
          for (var i = more == null ? 0 : 20; i < (more == null ? 20 : 30); i++)
            {
              'vendorOrderId': 'vendor-$i',
              'merchantName': 'محل $i',
              'branchLabel': 'فرع $i',
              'isSandbox': true,
            },
        ],
        'nextBefore': more == null ? 'cursor-20' : null,
        'isSandbox': true,
        'paymentInstructions': false,
      });
    });
    final first = await api.custodyTargets();
    final second = await api.custodyTargets(before: first.nextBefore);
    expect([...first.items, ...second.items].length, 30);
    expect(second.nextBefore, isNull);
  });
}
