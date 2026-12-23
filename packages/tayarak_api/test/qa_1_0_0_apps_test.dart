// QA 1.0.0 app fixes in the shared screens (docs/qa/QA_1.0.0_APPS.md): B5, B6, B8, B9, B10 and the cash line of B12.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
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

Json order(String status, {Json extra = const {}}) => {
  'id': 'o1',
  'status': status,
  'createdAt': '2026-12-12T07:00:00.000Z',
  'destinationText': 'عنوان تجريبي',
  'deliveryFeePiasters': 1900,
  'toPayPiasters': 15400,
  'substitutionPreference': 'CONTACT_ME',
  'vendorOrders': [
    {
      'id': 'v1',
      'status': status == 'CANCELLED'
          ? 'CANCELLED'
          : status == 'DELIVERED'
          ? 'DELIVERED'
          : 'ACCEPTED',
      'version': 2,
      'itemTotalPiasters': 13500,
      'branch': {
        'label': 'فرع تجريبي',
        'vendor': {'name': 'محل'},
      },
      'items': [],
    },
  ],
  'substitutions': [],
  ...extra,
};

Json address(String id, String label) => {
  'id': id,
  'label': label,
  'details': 'شارع تجريبي',
  'version': 0,
  'latitude': 27.18,
  'longitude': 31.18,
};

void main() {
  group('B9: whole-order cancellation is not offered after delivery', () {
    Json summary(String status, [Json extra = const {}]) => {
      'id': 'o1',
      'status': status,
      'productsTotalPiasters': 100,
      'vendorOrderCount': 1,
      'createdAt': '2026-12-12T07:00:00.000Z',
      ...extra,
    };
    test('from the status when the service gives no flag', () {
      expect(OrderSummary.fromJson(summary('CONFIRMED')).cancellable, isTrue);
      expect(OrderSummary.fromJson(summary('DELIVERED')).cancellable, isFalse);
      expect(OrderSummary.fromJson(summary('CANCELLED')).cancellable, isFalse);
    });
    test('the service flag wins when present', () {
      expect(
        OrderSummary.fromJson(
          summary('CONFIRMED', {'canRequestCancellation': false}),
        ).cancellable,
        isFalse,
      );
      expect(
        OrderSummary.fromJson(summary('DELIVERED', {'cancellable': true}))
            .cancellable,
        isTrue,
      );
    });
  });

  testWidgets('B6: a cancelled order never says "you will pay on delivery"', (
    tester,
  ) async {
    final api = await signedIn((request) async {
      if (request.url.path.endsWith('live/customer/orders')) {
        return json([order('CANCELLED')]);
      }
      return json({'message': 'unexpected'}, 404);
    });
    await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
    await tester.pumpAndSettle();
    expect(find.textContaining('هتدفع عند الاستلام'), findsNothing);
    expect(find.textContaining('منها توصيل'), findsNothing);
    expect(find.text('الطلب اتلغى، مفيش حاجة تدفعها'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'B8: "I received it all" disappears after a confirmation and stays hidden when the service says so',
    (tester) async {
      String? confirmedAt;
      final receipts = <String>[];
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          return json([
            order(
              'DELIVERED',
              extra: {'receivedConfirmedAt': ?confirmedAt, 'returnsOpen': true},
            ),
          ]);
        }
        if (request.url.path.endsWith('live/orders/o1/receipt')) {
          receipts.add(request.body);
          confirmedAt = '2026-12-12T08:00:00.000Z';
          return json({'ok': true}, 201);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(totalLine('دفعت عند الاستلام', egp(15400)), findsOneWidget);
      await tester.tap(find.text('استلمت طلبي كله'));
      await tester.pumpAndSettle();
      expect(receipts, hasLength(1));
      expect(find.text('استلمت طلبي كله'), findsNothing);
      expect(find.text('في مشكلة'), findsNothing);
      expect(find.text('أكّدت إنك استلمت طلبك كله.'), findsOneWidget);

      // Opened again later: the service's field keeps the buttons away.
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('استلمت طلبي كله'), findsNothing);
      expect(find.text('رجّع منتجات'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'B10: the orders screen reads again when the app comes back to the front, and every 15 s',
    (tester) async {
      var status = 'PENDING_CONFIRMATION';
      var reads = 0;
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/customer/orders')) {
          reads++;
          return json([order(status)]);
        }
        return json({'message': 'unexpected'}, 404);
      });
      await tester.pumpWidget(app(CustomerLiveOrdersScreen(api: api)));
      await tester.pumpAndSettle();
      expect(reads, 1);
      status = 'CONFIRMED';
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(
        find.text(liveStatusLabel('CONFIRMED', 1)),
        findsOneWidget,
        reason: 'the new status shows without pulling down',
      );
      await tester.pump(const Duration(seconds: 15));
      await tester.pumpAndSettle();
      expect(reads, 3);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 30));
      expect(reads, 3, reason: 'no reads after the screen closed');
    },
  );

  testWidgets(
    'B5: with no saved address, checkout opens the address form and comes back with the new address selected',
    (tester) async {
      final saved = <Json>[];
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('customer/addresses')) {
          return json({'items': saved});
        }
        return json({'message': 'unexpected'}, 404);
      });
      final cart = Cart.fromJson({
        'id': 'c1',
        'regionId': 'r1',
        'version': 1,
        'items': [],
      });
      await tester.pumpWidget(
        app(
          LiveCheckoutScreen(
            api: api,
            cart: cart,
            addAddress: (context) async {
              saved
                ..add(address('a1', 'الشغل'))
                ..add(address('a2', 'البيت'));
              return 'a2';
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('ضيف عنوان الأول من «عناويني».'), findsNothing);
      final add = find.widgetWithText(FilledButton, 'ضيف عنوان');
      expect(add, findsOneWidget);
      expect(tester.getSize(add).height, greaterThanOrEqualTo(48));
      await tester.tap(add);
      await tester.pumpAndSettle();
      // The address row carries the chosen address's id and how many are saved.
      expect(
        find.byKey(const ValueKey('place:a2:2')),
        findsOneWidget,
        reason: 'the new address is selected',
      );
      final price = tester.widget<FilledButton>(
        find.widgetWithText(FilledButton, 'احسب سعر التوصيل'),
      );
      expect(price.onPressed, isNotNull);
      expect(find.text('عنوان جديد'), findsOneWidget);
    },
  );

  testWidgets(
    'B12: between paying the shop and delivering, the Rider sees what they paid and what is left to collect, never a minus',
    (tester) async {
      final api = await signedIn((request) async {
        if (request.url.path.endsWith('live/rider/orders')) {
          return json([
            {
              'id': 'o1',
              'status': 'PICKING_UP',
              'destinationText': 'عنوان تجريبي',
              'deliveryFeePiasters': 1900,
              'toCollectPiasters': 15400,
              'vendorOrders': [],
              'cashLedgerEntries': [],
            },
          ]);
        }
        if (request.url.path.endsWith('live/rider/statement')) {
          return json({
            'period': 'WEEK',
            'periodStart': '2026-12-06T22:00:00.000Z',
            'periodEnd': '2026-12-13T22:00:00.000Z',
            'rows': [],
            'position': {
              'net_cash_piasters': -9000,
              'commission_outstanding_piasters': 0,
            },
          });
        }
        return json({'message': 'unexpected'}, 404);
      }, role: 'RIDER');
      await tester.pumpWidget(app(RiderLiveScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.textContaining('-'), findsNothing);
      expect(find.textContaining('−'), findsNothing);
      expect(
        find.text('الكاش اللي معاك من التوصيل: ${egp(0)}'),
        findsOneWidget,
      );
      expect(
        find.textContaining('دفعت للمحلات من جيبك ${egp(9000)}'),
        findsOneWidget,
      );
      expect(find.textContaining('هتحصّل ${egp(15400)}'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets('the new lines fit a small phone at text size 2.0', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(360, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    Widget big(Widget screen) => MaterialApp(
      theme: tayarakTheme(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: const TextScaler.linear(2)),
        child: Directionality(textDirection: TextDirection.rtl, child: child!),
      ),
      home: screen,
    );
    final customer = await signedIn((request) async {
      if (request.url.path.endsWith('live/customer/orders')) {
        return json([
          order('CANCELLED'),
          order(
            'DELIVERED',
            extra: {'id': 'o2', 'receivedConfirmedAt': '2026-12-12T08:00:00Z'},
          ),
        ]);
      }
      if (request.url.path.endsWith('customer/addresses')) {
        return json({'items': []});
      }
      return json({'message': 'unexpected'}, 404);
    });
    await tester.pumpWidget(big(CustomerLiveOrdersScreen(api: customer)));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(
      big(
        LiveCheckoutScreen(
          api: customer,
          cart: Cart.fromJson({'id': 'c1', 'version': 1, 'items': []}),
          addAddress: (_) async => null,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('ضيف عنوان'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
