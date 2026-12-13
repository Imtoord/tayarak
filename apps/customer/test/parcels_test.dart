import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/parcel_screens.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_customer/connected_customer.dart';
import 'package:tayarak_customer/main.dart';

import 'connected_test.dart' show logged, response;

/// A signed-in customer whose region has parcels [open] or not.
Future<TayarakApi> customer({
  required bool open,
  List<Object> orders = const [],
}) => logged((http.Request r) async {
  final path = r.url.path;
  if (path.endsWith('/cart')) {
    return response({'id': 'c1', 'regionId': 'r1', 'version': 1, 'items': []});
  }
  if (path.endsWith('/regions')) {
    return response([
      {'id': 'r1', 'name': 'منطقة تجريبية'},
    ]);
  }
  if (path.endsWith('parcels/availability')) {
    return response({
      'regionId': 'r1',
      'available': open,
      'paused': false,
      'policy': {
        'version': '2026-12-11',
        'maxValuePiasters': 500000,
        'maxWeightGrams': 20000,
        'twoWheelMaxWeightGrams': 10000,
        'claimHours': 72,
        'returnFee': 'SAME_AS_DELIVERY',
        'prohibited': ['WEAPONS', 'MONEY'],
      },
      'vehicles': open
          ? [
              {
                'vehicleType': 'MOTORCYCLE',
                'sizes': ['SMALL'],
              },
            ]
          : [],
    });
  }
  if (path.endsWith('/parcels')) return response([]);
  if (path.endsWith('/orders')) {
    return response({
      'items': orders,
      'pageInfo': {'hasMore': false, 'nextCursor': null},
    });
  }
  return response({});
});

Future<void> tapParcelTile(WidgetTester tester) async {
  await tester.tap(find.text('توصيل طرود'));
  await tester.pumpAndSettle();
}

/// A tall phone, so the four service tiles are on screen without scrolling.
void phone(WidgetTester tester) {
  tester.view
    ..physicalSize = const Size(412, 2400)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

void main() {
  testWidgets('a guest is asked to sign in first', (tester) async {
    phone(tester);
    await tester.pumpWidget(const TayarakCustomer());
    await tester.pumpAndSettle();
    await tapParcelTile(tester);
    expect(find.text('سجّل دخولك علشان تبعت طرد.'), findsOneWidget);
    expect(find.text('تسجيل الدخول'), findsWidgets);
  });

  testWidgets(
    'where parcels are closed, the same "not available yet" sheet as before',
    (tester) async {
      phone(tester);
      final api = await customer(open: false);
      await tester.pumpWidget(MaterialApp(home: CustomerHome(client: api)));
      await tester.pumpAndSettle();
      await tapParcelTile(tester);
      expect(
        find.text('الخدمة دي لسه مش متاحة. هتظهر هنا أول ما تتفعّل.'),
        findsOneWidget,
      );
      expect(find.byType(ParcelHomeScreen), findsNothing);
    },
  );

  testWidgets('where parcels are open, the parcel hub opens', (tester) async {
    phone(tester);
    final api = await customer(open: true);
    await tester.pumpWidget(MaterialApp(home: CustomerHome(client: api)));
    await tester.pumpAndSettle();
    await tapParcelTile(tester);
    expect(find.byType(ParcelHomeScreen), findsOneWidget);
    expect(find.text('ابعت أي حاجة لأي حد في منطقتك'), findsOneWidget);
    expect(find.text('لسه مابعتش طرود'), findsOneWidget);
  });

  testWidgets('a parcel in "my orders" reads as a parcel and opens its page', (
    tester,
  ) async {
    final api = await customer(
      open: true,
      orders: [
        {
          'id': 'cparcel000000000000001',
          'kind': 'PARCEL',
          'status': 'OUT_FOR_DELIVERY',
          'isSandbox': false,
          'productsTotalPiasters': 0,
          'vendorOrderCount': 0,
          'createdAt': '2026-12-10T10:00:00.000Z',
          'latestCancellation': null,
        },
      ],
    );
    await tester.pumpWidget(MaterialApp(home: CustomerOrders(api: api)));
    await tester.pumpAndSettle();
    expect(find.text('طرد • مع المندوب'), findsOneWidget);
    expect(find.text('طلب من 0 محلات'), findsNothing);
    await tester.tap(find.text('طرد • مع المندوب'));
    await tester.pumpAndSettle();
    expect(find.byType(ParcelDetailScreen), findsOneWidget);
  });
}
