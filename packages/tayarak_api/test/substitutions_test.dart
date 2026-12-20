import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/substitutions_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Widget app(Widget screen) => MaterialApp(
  theme: tayarakTheme(),
  builder: (context, child) =>
      Directionality(textDirection: TextDirection.rtl, child: child!),
  home: screen,
);

Json replace([Json change = const {}]) => {
  'id': 's1',
  'orderId': 'o1',
  'vendorOrderId': 'v1',
  'orderItemId': 'i1',
  'kind': 'REPLACE',
  'status': 'PENDING',
  'version': 0,
  'preference': 'CONTACT_ME',
  'oldNameSnapshot': 'لبن كامل الدسم',
  'oldUnitPricePiasters': 1000,
  'oldQty': 2,
  'oldLineTotalPiasters': 2000,
  'keptQty': 0,
  'replacementProductId': 'p2',
  'newNameSnapshot': 'لبن خالي الدسم',
  'newUnitPricePiasters': 1250,
  'replacementQty': 2,
  'newLineTotalPiasters': 2500,
  'differencePiasters': 500,
  'expiresAt': '2026-12-08T10:00:00.000Z',
  'needsCustomer': true,
  'canReject': true,
  ...change,
};

Json removal = replace({
  'id': 's2',
  'kind': 'REMOVE',
  'keptQty': 1,
  'replacementProductId': null,
  'newNameSnapshot': null,
  'newUnitPricePiasters': null,
  'replacementQty': null,
  'newLineTotalPiasters': 1000,
  'differencePiasters': -1000,
  'canReject': false,
});

Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler, {
  String role = 'CUSTOMER',
}) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((request) async {
      if (request.url.path.endsWith('login')) {
        return json({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (request.url.path.endsWith('auth/me')) {
        return json({'id': 'me', 'role': role, 'displayName': 'تجريبي'});
      }
      return handler(request);
    }),
  );
  await api.login('+10000000000', 'synthetic password', requiredRole: role);
  return api;
}

void main() {
  test('reads proposals and lines strictly', () {
    final s = Substitution.fromJson(replace());
    expect(s.isIncrease, isTrue);
    expect(s.missingQty, 2);
    expect(Substitution.fromJson(removal).canReject, isFalse);
    expect(
      () => Substitution.fromJson(replace({'differencePiasters': 1})),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => Substitution.fromJson(replace({'newNameSnapshot': null})),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => Substitution.fromJson(replace({'status': 'SOMETHING'})),
      throwsA(isA<ApiException>()),
    );
    final line = OrderLine.fromJson({
      'id': 'i1',
      'productNameSnapshot': 'عيش',
      'qty': 4,
      'removedQty': 1,
      'unitPricePiasters': 250,
    });
    expect([line.remaining, line.totalPiasters, line.gone], [3, 750, false]);
    expect(
      () => OrderLine.fromJson({
        'id': 'i1',
        'productNameSnapshot': 'عيش',
        'qty': 1,
        'removedQty': 2,
        'unitPricePiasters': 250,
      }),
      throwsA(isA<ApiException>()),
    );
  });

  testWidgets(
    'the proposal card shows the old and new item, the price and the new total, and answers',
    (tester) async {
      final answers = <bool>[];
      await tester.pumpWidget(
        app(
          Scaffold(
            body: ListView(
              children: [
                SubstitutionCard(
                  change: Substitution.fromJson(replace()),
                  newTotalPiasters: 4500,
                  onAnswer: answers.add,
                ),
                SubstitutionCard(
                  change: Substitution.fromJson(removal),
                  newTotalPiasters: 2000,
                  onAnswer: answers.add,
                ),
              ],
            ),
          ),
        ),
      );
      expect(find.text('المحل بيقترح بديل'), findsOneWidget);
      expect(find.textContaining('كان: لبن كامل الدسم × 2'), findsNWidgets(2));
      expect(find.textContaining('البديل: لبن خالي الدسم × 2'), findsOneWidget);
      expect(find.text('هتدفع ${egp(500)} زيادة'), findsOneWidget);
      expect(find.textContaining(egp(4500)), findsOneWidget);
      expect(find.text('هتدفع ${egp(1000)} أقل'), findsOneWidget);
      expect(find.text('هيفضل: لبن كامل الدسم × 1'), findsOneWidget);
      // A missing item is acknowledged, never refused.
      expect(find.text('لأ، شيله من الطلب'), findsOneWidget);
      await tester.tap(find.text('موافق على البديل'));
      await tester.tap(find.text('لأ، شيله من الطلب'));
      await tester.tap(find.text('تمام، شفته'));
      expect(answers, [true, false, true]);
    },
  );

  testWidgets(
    'the preference choice starts at asking first and reports a change',
    (tester) async {
      var value = 'CONTACT_ME';
      await tester.pumpWidget(
        app(
          StatefulBuilder(
            builder: (context, setState) => Scaffold(
              body: SubstitutionPreferencePicker(
                value: value,
                onChanged: (v) => setState(() => value = v),
              ),
            ),
          ),
        ),
      );
      for (final label in substitutionPreferenceLabels.values) {
        expect(find.text(label), findsOneWidget);
      }
      await tester.tap(find.text('شيل الناقص من الطلب'));
      await tester.pump();
      expect(value, 'REMOVE_MISSING');
    },
  );

  testWidgets(
    'history lines strike removed units and name what a replacement replaces',
    (tester) async {
      await tester.pumpWidget(
        app(
          Scaffold(
            body: OrderLinesList(
              lines: [
                for (final v in [
                  {
                    'id': 'a',
                    'productNameSnapshot': 'لبن',
                    'qty': 2,
                    'removedQty': 2,
                    'unitPricePiasters': 1000,
                  },
                  {
                    'id': 'b',
                    'productNameSnapshot': 'زبادي',
                    'qty': 1,
                    'removedQty': 0,
                    'unitPricePiasters': 800,
                    'replacesItemId': 'a',
                  },
                  {
                    'id': 'c',
                    'productNameSnapshot': 'عيش',
                    'qty': 4,
                    'removedQty': 1,
                    'unitPricePiasters': 250,
                  },
                ])
                  OrderLine.fromJson(v),
              ],
            ),
          ),
        ),
      );
      expect(find.bySemanticsLabel('لبن اتشال'), findsOneWidget);
      expect(find.bySemanticsLabel('عيش عدد 3 بدل 4'), findsOneWidget);
      expect(find.textContaining('بديل لبن'), findsOneWidget);
      expect(find.text(egp(750)), findsOneWidget);
    },
  );

  testWidgets(
    'the customer answers a waiting change from the order and sees the new total',
    (tester) async {
      final decisions = <String>[];
      var answered = false;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([
            {
              'id': 'o1',
              'status': 'CONFIRMED',
              'createdAt': '2026-12-06T10:00:00.000Z',
              'destinationText': 'عنوان تجريبي',
              'deliveryFeePiasters': 2000,
              'toPayPiasters': answered ? 4500 : 4000,
              'substitutionPreference': 'CONTACT_ME',
              'vendorOrders': [
                {
                  'id': 'v1',
                  'status': 'PREPARING',
                  'version': 3,
                  'itemTotalPiasters': answered ? 2500 : 2000,
                  'branch': {
                    'label': 'فرع تجريبي',
                    'vendor': {'name': 'محل'},
                  },
                  'items': [
                    {
                      'id': 'i1',
                      'productNameSnapshot': 'لبن كامل الدسم',
                      'qty': 2,
                      'removedQty': answered ? 2 : 0,
                      'unitPricePiasters': 1000,
                    },
                  ],
                },
              ],
              'substitutions': [
                answered
                    ? replace({
                        'status': 'APPLIED',
                        'needsCustomer': false,
                        'canReject': false,
                      })
                    : replace(),
              ],
            },
          ]);
        }
        if (request.url.path.endsWith('substitutions/s1/decision')) {
          decisions.add(
            '${request.headers['Idempotency-Key']}:${request.body}',
          );
          answered = true;
          return json({}, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('المحل بيقترح بديل'), findsOneWidget);
      expect(
        find.textContaining('الإجمالي الجديد عند الاستلام ${egp(4500)}'),
        findsOneWidget,
      );
      await tester.tap(find.text('موافق على البديل'));
      await tester.pumpAndSettle();
      expect(decisions, hasLength(1));
      expect(decisions.single, contains('"approve":true'));
      expect(decisions.single, contains('"expectedVersion":0'));
      expect(find.text('المحل بيقترح بديل'), findsNothing);
      expect(
        find.textContaining('هتدفع عند الاستلام ${egp(4500)}'),
        findsOneWidget,
      );
      expect(find.textContaining('اتطبق'), findsOneWidget);
    },
  );

  testWidgets(
    'FIN-01: after a pickup the customer asks support to cancel; the order stays and nothing is promised',
    (tester) async {
      final asks = <String>[];
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([
            {
              'id': 'o1',
              'status': 'PICKING_UP',
              'createdAt': '2026-12-06T10:00:00.000Z',
              'destinationText': 'عنوان تجريبي',
              'deliveryFeePiasters': 2000,
              'toPayPiasters': 4000,
              'substitutionPreference': 'CONTACT_ME',
              'vendorOrders': [
                {
                  'id': 'v1',
                  'status': 'PICKED_UP',
                  'version': 3,
                  'itemTotalPiasters': 2000,
                  'branch': {
                    'label': 'فرع تجريبي',
                    'vendor': {'name': 'محل'},
                  },
                  'items': [],
                },
              ],
              'substitutions': [],
            },
          ]);
        }
        if (request.url.path.endsWith('live/orders/o1/cancel')) {
          asks.add(request.body);
          return json({
            'orderId': 'o1',
            'status': 'PICKING_UP',
            'awaitingReturn': [],
            'needsSupport': true,
            'supportTicketId': 't1',
          }, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('إلغاء الطلب'), findsNothing);
      await tester.tap(find.text('اطلب إلغاء من الدعم'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'مش هكون في البيت');
      await tester.tap(find.text('إرسال'));
      await tester.pumpAndSettle();
      expect(asks.single, contains('مش هكون في البيت'));
      expect(find.textContaining('طلب الإلغاء اتبعت للدعم'), findsOneWidget);
      expect(find.textContaining('مفيش فلوس اتحركت'), findsOneWidget);
      expect(find.text('اطلب إلغاء من الدعم'), findsNothing);
    },
  );

  testWidgets(
    'the Rider sees the changed lines and pays the shop the new goods total',
    (tester) async {
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/rider/orders')) {
          return json([
            {
              'id': 'o1',
              'status': 'CONFIRMED',
              'destinationText': 'عنوان تجريبي',
              'deliveryFeePiasters': 2000,
              'toCollectPiasters': 2000,
              'vendorOrders': [
                {
                  'id': 'v1',
                  'status': 'READY',
                  'version': 5,
                  'itemTotalPiasters': 1000,
                  'branch': {
                    'label': 'فرع',
                    'addressText': 'شارع تجريبي',
                    'vendor': {'name': 'محل'},
                  },
                  'items': [
                    {
                      'id': 'i1',
                      'productNameSnapshot': 'لبن',
                      'qty': 3,
                      'removedQty': 2,
                      'unitPricePiasters': 1000,
                    },
                  ],
                },
              ],
              'cashLedgerEntries': [],
            },
          ]);
        }
        return json({'message': 'off'}, 503);
      }, role: 'RIDER');
      await tester.pumpWidget(app(RiderLiveScreen(api: api)));
      await tester.pumpAndSettle();
      // One left of three: the count in its box, the old count struck out under the name.
      expect(find.text('1×'), findsOneWidget);
      expect(find.text('كان × 3'), findsOneWidget);
      expect(find.text('دفعت ${egp(1000)} واستلمت'), findsOneWidget);
    },
  );

  testWidgets(
    'real-order chat links appear only when the server says chat is on',
    (tester) async {
      tester.view.physicalSize = const Size(400, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var chat = false;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([
            {
              'id': 'o1',
              'status': 'PICKING_UP',
              'createdAt': '2026-12-06T10:00:00.000Z',
              'destinationText': 'عنوان تجريبي',
              'deliveryFeePiasters': 2000,
              'toPayPiasters': 4000,
              'substitutionPreference': 'CONTACT_ME',
              'chatAvailable': chat,
              'riderAssigned': true,
              'vendorOrders': [
                {
                  'id': 'v1',
                  'status': 'READY',
                  'version': 3,
                  'itemTotalPiasters': 2000,
                  'branch': {
                    'label': 'فرع تجريبي',
                    'vendor': {'name': 'محل'},
                  },
                  'items': [],
                },
              ],
              'substitutions': [],
            },
          ]);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('كلّم المندوب'), findsNothing);
      chat = true;
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('كلّم المندوب'), findsOneWidget);
      expect(find.textContaining('كلّم المحل'), findsOneWidget);
    },
  );
}
