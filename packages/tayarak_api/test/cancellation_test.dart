// What the customer and the Rider see and may do on a real order that is being cancelled (PR #207 audit).
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'total_line.dart';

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

Future<TayarakApi> signedIn(
  Future<http.Response> Function(http.Request) handler,
  String role,
) async {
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

Json shop(String id, String status) => {
  'id': id,
  'status': status,
  'version': 1,
  'itemTotalPiasters': 1000,
  'branch': {
    'label': 'فرع',
    'vendor': {'name': 'محل $id'},
  },
  'items': [],
};

Json customerOrder(String status, List<Json> shops) => {
  'id': 'o1',
  'status': status,
  'createdAt': '2026-12-12T07:00:00.000Z',
  'deliveryFeePiasters': 500,
  'toPayPiasters': 1500,
  'vendorOrders': shops,
};

Json entry(String kind, String shop, String? answer) => {
  'id': '$kind-$shop',
  'kind': kind,
  'vendorOrderId': shop,
  'amountPiasters': 1000,
  'acknowledgement': answer == null ? null : {'answer': answer},
};

Json riderOrder(
  String status,
  List<Json> shops, [
  List<Json> rows = const [],
]) => {
  'id': 'o1',
  'status': status,
  'destinationText': 'عنوان العميل',
  'deliveryFeePiasters': 500,
  'toCollectPiasters': 1500,
  'vendorOrders': shops,
  'cashLedgerEntries': rows,
};

Future<void> showTall(WidgetTester tester, Widget screen) async {
  tester.view.physicalSize = const Size(400, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(app(screen));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'the customer may cancel only while it can still mean something',
    (tester) async {
      for (final (status, part, cancel, askSupport) in [
        ('PENDING_CONFIRMATION', 'PENDING', true, false),
        ('CONFIRMED', 'PREPARING', true, false),
        ('PICKING_UP', 'READY', true, false),
        ('OUT_FOR_DELIVERY', 'PICKED_UP', false, true),
        ('CANCELLATION_REQUESTED', 'READY', false, false),
        ('CANCELLED', 'CANCELLED', false, false),
        ('DELIVERED', 'DELIVERED', false, false),
        ('DISPUTED', 'DELIVERED', false, false),
      ]) {
        final api = await signedIn(
          (_) async => json([
            customerOrder(status, [shop('v1', part)]),
          ]),
          'CUSTOMER',
        );
        await showTall(tester, CustomerLiveOrdersScreen(api: api));
        expect(
          find.text('إلغاء الطلب'),
          cancel ? findsOneWidget : findsNothing,
          reason: status,
        );
        expect(
          find.text('اطلب إلغاء من الدعم'),
          askSupport ? findsOneWidget : findsNothing,
          reason: status,
        );
        if (status.startsWith('CANCEL')) {
          expect(find.textContaining('هتدفع عند الاستلام'), findsNothing);
          expect(find.textContaining('مفيش حاجة تدفعها'), findsOneWidget);
        }
        if (status == 'DISPUTED') {
          expect(find.textContaining('دفعت عند الاستلام'), findsOneWidget);
        }
        await tester.pumpWidget(const SizedBox());
      }
    },
  );

  testWidgets(
    'a refused cancellation keeps its reason on the screen after the list is read again',
    (tester) async {
      var reads = 0;
      final api = await signedIn((request) async {
        if (request.method == 'POST') {
          return json({
            'message': 'This order is already finished',
            'statusCode': 409,
          }, 409);
        }
        reads++;
        return json([
          customerOrder(reads == 1 ? 'CONFIRMED' : 'CANCELLED', [
            shop('v1', reads == 1 ? 'ACCEPTED' : 'CANCELLED'),
          ]),
        ]);
      }, 'CUSTOMER');
      await showTall(tester, CustomerLiveOrdersScreen(api: api));
      await tester.tap(find.text('إلغاء الطلب'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'غيّرت رأيي');
      await tester.tap(find.byType(FilledButton).last);
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(find.text('الطلب ده خلص أو اتلغى بالفعل.'), findsOneWidget);
      expect(find.text('إلغاء الطلب'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a shop that refused its part is not in the bill: the lines add up to the cash to pay',
    (tester) async {
      Future<List<String>> bill(String status, List<Json> shops) async {
        final api = await signedIn(
          (_) async => json([customerOrder(status, shops)]),
          'CUSTOMER',
        );
        await tester.pumpWidget(const SizedBox());
        await showTall(tester, CustomerLiveOrdersScreen(api: api));
        return [
          for (final row in tester.widgetList<KvRow>(find.byType(KvRow)))
            if (!row.total) '${row.label}: ${row.value}',
        ];
      }

      // 10.00 for the shop that accepted (12.00 less its own 2.00 discount) and 5.00 delivery are the 15.00 to pay.
      expect(
        await bill('CONFIRMED', [
          {
            ...shop('v1', 'ACCEPTED'),
            'itemTotalPiasters': 1200,
            'shopDiscountPiasters': 200,
          },
          shop('v2', 'CANCELLED'),
        ]),
        ['${isolate('محل v1 • فرع')}: ${egp(1000)}', 'التوصيل: ${egp(500)}'],
      );
      expect(totalLine('هتدفع عند الاستلام', egp(1500)), findsOneWidget);
      expect(find.text('اتلغى'), findsOneWidget, reason: 'the shop is marked');
      // A wholly cancelled order keeps what was ordered, and says that nothing is paid.
      expect(
        await bill('CANCELLED', [
          shop('v1', 'CANCELLED'),
          shop('v2', 'CANCELLED'),
        ]),
        hasLength(2),
      );
      expect(find.text('الطلب اتلغى، مفيش حاجة تدفعها'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  test('an accepted order says what its shops are doing now', () {
    String state(String status, List<String> shops) => customerOrderState(
      LiveCustomerOrder.fromJson(
        customerOrder(status, [
          for (final (index, now) in shops.indexed) shop('v$index', now),
        ]),
      ),
    );
    expect(state('PENDING_CONFIRMATION', ['PENDING']), 'مستني المحل');
    expect(state('CONFIRMED', ['ACCEPTED']), 'المحل قبل');
    expect(state('CONFIRMED', ['PREPARING']), 'طلبك بيتجهز');
    expect(state('CONFIRMED', ['ACCEPTED', 'READY']), 'طلبك بيتجهز');
    expect(state('CONFIRMED', ['READY', 'CANCELLED']), 'طلبك جاهز');
    expect(state('OUT_FOR_DELIVERY', ['PICKED_UP']), 'في الطريق ليك');
  });

  test('an order that ended in a dispute has no open conversation', () {
    bool open(String status) => LiveCustomerOrder.fromJson({
      ...customerOrder(status, [shop('v1', 'PICKED_UP')]),
      'chatAvailable': true,
    }).chatAvailable;
    expect(open('OUT_FOR_DELIVERY'), isTrue);
    expect(open('DISPUTED'), isFalse);
  });

  testWidgets(
    'a cancellation that became a support request says so, and is not offered again',
    (tester) async {
      var pickedUp = false;
      final keys = <String?>[];
      final api = await signedIn((request) async {
        if (request.method == 'POST') {
          keys.add(request.headers['Idempotency-Key']);
          if (keys.length == 1) throw http.ClientException('connection lost');
          // The Rider took the goods while the customer was writing the reason.
          pickedUp = true;
          return json({
            'orderId': 'o1',
            'status': 'PICKING_UP',
            'needsSupport': true,
          }, 201);
        }
        return json([
          customerOrder('PICKING_UP', [
            shop('v1', pickedUp ? 'PICKED_UP' : 'READY'),
          ]),
        ]);
      }, 'CUSTOMER');
      await showTall(tester, CustomerLiveOrdersScreen(api: api));
      Future<void> cancel(String reason) async {
        await tester.tap(find.text('إلغاء الطلب'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField), reason);
        await tester.tap(find.byType(FilledButton).last);
        await tester.pumpAndSettle();
      }

      await cancel('غيّرت رأيي');
      await cancel('اتأخر');
      expect(keys, hasLength(2));
      expect(keys.first, isNot(keys.last), reason: 'another reason');
      expect(find.textContaining('طلب الإلغاء اتبعت للدعم'), findsOneWidget);
      expect(find.text('اطلب إلغاء من الدعم'), findsNothing);
      expect(find.text('إلغاء الطلب'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the Rider never pays or delivers a cancelled order, and gets back only what was paid',
    (tester) async {
      Future<void> open(Json order) async {
        final api = await signedIn(
          (request) async => request.url.path.endsWith('rider/orders')
              ? json([order])
              : json({}, 404),
          'RIDER',
        );
        await showTall(tester, RiderLiveScreen(api: api));
      }

      await open(
        riderOrder(
          'CANCELLATION_REQUESTED',
          [shop('v1', 'PICKED_UP'), shop('v2', 'READY')],
          [entry('MERCHANT_GOODS_PAYMENT', 'v1', 'CONFIRMED')],
        ),
      );
      expect(find.textContaining('فمتسلّمش حاجة للعميل'), findsOneWidget);
      expect(find.textContaining('عنوان العميل'), findsNothing);
      expect(find.textContaining('دفعت للمحل'), findsNothing);
      expect(find.textContaining('حصّل من العميل'), findsNothing);
      expect(find.textContaining('المحل رجّعلي'), findsOneWidget);
      expect(find.text('الطلب اتلغى. متدفعش للمحل ده.'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());

      await open(
        riderOrder(
          'CANCELLATION_REQUESTED',
          [shop('v1', 'PICKED_UP')],
          [
            entry('MERCHANT_GOODS_PAYMENT', 'v1', 'CONFIRMED'),
            entry('MERCHANT_GOODS_REFUND', 'v1', null),
          ],
        ),
      );
      expect(find.textContaining('المحل رجّعلي'), findsNothing);
      expect(find.textContaining('سجّلت إن فلوسك رجعت'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
