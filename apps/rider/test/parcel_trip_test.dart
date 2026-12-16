import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/rider_parcel_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';

import 'live_trip_test.dart' show response;

/// A Rider with one parcel on the route, or one parcel offer waiting.
Future<void> show(WidgetTester tester, {bool offer = false}) async {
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
          'id': 'r1',
          'displayName': 'طيار تجريبي',
          'role': 'RIDER',
        });
      }
      if (path.endsWith('custody-capabilities')) {
        return response({
          'protocolVersion': 1,
          'isSandboxOnly': true,
          'role': 'RIDER',
          'historyEnabled': true,
          'merchantDeclarationEnabled': false,
          'riderAcknowledgementEnabled': true,
          'realCustodyEnabled': false,
          'financialMovement': false,
          'providerRequestSent': false,
        });
      }
      if (path.endsWith('self')) {
        return response({
          'activeMasterOrderCount': offer ? 0 : 1,
          'rider': {'status': 'ACTIVE', 'online': true},
          'offers': [
            if (offer)
              {
                'id': 'offer-1',
                'job': {'orderId': 'parcel-1'},
                'kind': 'PARCEL',
                'parcelSize': 'MEDIUM',
                'shops': [],
                'shopCount': 0,
                'routeMeters': 2400,
                'earningsPiasters': 2000,
                'cashNeededPiasters': 0,
                'expiresAt': DateTime.now()
                    .add(const Duration(minutes: 4))
                    .toIso8601String(),
              },
          ],
        });
      }
      if (path.endsWith('rider/route') && !offer) {
        return response({
          'geometryState': 'DISABLED',
          'route': {
            'id': 'route-1',
            'version': 1,
            'isFrozen': false,
            'mode': 'LIVE',
            'activeMasterOrderCount': 1,
            'maxOrders': 3,
            'riderLocation': null,
            'geometry': null,
            'stops': [
              {
                'key': 'parcel-1:pickup',
                'orderId': 'parcel-1',
                'kind': 'PICKUP',
                'lat': 27.556,
                'lng': 30.8085,
                'title': 'استلام الطرد',
                'address': 'البيت',
                'parcel': true,
              },
              {
                'key': 'parcel-1',
                'orderId': 'parcel-1',
                'kind': 'DROPOFF',
                'lat': 27.557,
                'lng': 30.809,
                'title': 'تسليم الطرد • منى',
                'address': 'الشغل',
                'parcel': true,
              },
            ],
          },
        });
      }
      if (path.endsWith('parcels/rider')) return response([]);
      return response({'items': []});
    }),
  );
  await api.login(
    '+19950000000002',
    'synthetic test password',
    requiredRole: 'RIDER',
  );
  await tester.pumpWidget(
    MaterialApp(
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: ConnectedRider(client: api),
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'a parcel stop opens the parcels screen, never the shop payment',
    (tester) async {
      await show(tester);
      expect(find.text('دفع تمن البضاعة للمحل'), findsNothing);
      final go = find.widgetWithText(FilledButton, 'استلم الطرد من الراسل');
      await tester.scrollUntilVisible(
        go,
        150,
        scrollable: find.byType(Scrollable).first,
      );
      tester.widget<FilledButton>(go).onPressed!();
      await tester.pumpAndSettle();
      expect(find.byType(RiderParcelsScreen), findsOneWidget);
      expect(find.byType(RiderLiveScreen), findsNothing);
    },
  );

  testWidgets('a parcel offer shows its size, the share and no shop cash', (
    tester,
  ) async {
    await show(tester, offer: true);
    await tester.scrollUntilVisible(
      find.text('عرض طرد متوسط'),
      150,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('عرض طرد متوسط'), findsOneWidget);
    expect(find.text('من الراسل للمستلم'), findsOneWidget);
    expect(find.text('مفيش'), findsOneWidget);
    expect(find.text('هتستلم من:'), findsNothing);
    expect(
      find.text('عنوان الاستلام والتسليم بيظهروا بعد القبول.'),
      findsOneWidget,
    );
  });
}
