import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/home_live_strip.dart';

http.Response response(Object? value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Future<TayarakApi> signedIn(List<Map<String, Object?>> orders) async {
  final api = TayarakApi(
    base: Uri.parse('https://synthetic.example/api/'),
    transport: MockClient((r) async {
      final path = r.url.path;
      if (path.endsWith('login')) {
        return response({
          'accessToken': 'A' * 43,
          'expiresAt': DateTime.now()
              .add(const Duration(hours: 1))
              .toIso8601String(),
        });
      }
      if (path.endsWith('me')) {
        return response({
          'id': 'c1',
          'displayName': 'عميل',
          'role': 'CUSTOMER',
        });
      }
      if (path.endsWith('live/customer/orders')) return response(orders);
      if (path.endsWith('/cart')) {
        return response({
          'id': 'cart',
          'regionId': 'r1',
          'version': 0,
          'productsTotalPiasters': 0,
          'items': [],
        });
      }
      if (path.endsWith('catalog/branches')) {
        return response([
          {
            'id': 'b1',
            'regionId': 'r1',
            'label': 'فرع ديروط',
            'openNow': true,
            'vendor': {'id': 'v1', 'name': 'مخبز الفجر', 'category': 'BAKERY'},
          },
          {
            'id': 'b2',
            'regionId': 'r1',
            'label': 'فرع المحطة',
            'openNow': false,
            'vendor': {
              'id': 'v2',
              'name': 'مطعم مقفول',
              'category': 'RESTAURANT',
            },
          },
        ]);
      }
      return response({'message': 'none'}, 404);
    }),
  );
  await api.login('+10000000000', 'test password 1', requiredRole: 'CUSTOMER');
  return api;
}

Widget app(Widget child) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: Scaffold(body: ListView(children: [child])),
);

void main() {
  testWidgets('an order on its way comes first, and opens «طلباتي»', (t) async {
    var opened = 0;
    final api = await signedIn([
      {
        'id': 'o1',
        'status': 'OUT_FOR_DELIVERY',
        'createdAt': DateTime.now().toIso8601String(),
        'destinationText': 'البيت',
        'deliveryFeePiasters': 1500,
        'toPayPiasters': 2500,
        'productsTotalPiasters': 1000,
        'vendorOrders': [
          {
            'id': 'vo1',
            'status': 'PICKED_UP',
            'version': 1,
            'itemTotalPiasters': 1000,
            'branch': {
              'label': 'فرع ديروط',
              'vendor': {'name': 'مخبز الفجر'},
            },
          },
        ],
        'cashLedgerEntries': [],
      },
    ]);
    await t.pumpWidget(
      app(
        HomeLiveStrip(api: api, region: 'ديروط', onOpenOrders: () => opened++),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('طلبك: في الطريق ليك'), findsOneWidget);
    expect(find.text('مخبز الفجر'), findsOneWidget);
    expect(find.text('مفتوح دلوقتي'), findsNothing);
    await t.tap(find.byKey(const Key('home-active-order')));
    expect(opened, 1);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('no order: the shops open now, and only those', (t) async {
    final api = await signedIn([
      {
        'id': 'o0',
        'status': 'DELIVERED',
        'createdAt': DateTime.now().toIso8601String(),
        'deliveryFeePiasters': 1500,
        'toPayPiasters': 1500,
        'productsTotalPiasters': 0,
        'vendorOrders': [],
        'cashLedgerEntries': [],
      },
    ]);
    await t.pumpWidget(
      app(HomeLiveStrip(api: api, region: 'ديروط', onOpenOrders: () {})),
    );
    await t.pumpAndSettle();
    expect(find.text('مفتوح دلوقتي'), findsOneWidget);
    expect(find.textContaining('مخبز الفجر'), findsWidgets);
    expect(find.textContaining('مطعم مقفول'), findsNothing);
    // A plain list of open shops: no «مميز» badge.
    expect(find.text('مميز'), findsNothing);
    expect(find.byKey(const Key('home-active-order')), findsNothing);
    await t.pumpWidget(const SizedBox());
    api.close();
  });

  testWidgets('no area chosen: nothing at all', (t) async {
    final api = await signedIn([]);
    await t.pumpWidget(
      app(HomeLiveStrip(api: api, region: null, onOpenOrders: () {})),
    );
    await t.pumpAndSettle();
    expect(find.text('مفتوح دلوقتي'), findsNothing);
    await t.pumpWidget(const SizedBox());
    api.close();
  });
}
