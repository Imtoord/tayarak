import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/rider_parcel_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';

import 'live_trip_test.dart' show response;
import 'resilience_test.dart' show RiderService, press, tallPhone;
import 'pages.dart';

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
  await readPage(tester);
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

  testWidgets(
    'a parcel trip names the sender and the recipient, and the sender again on the way back',
    (tester) async {
      tallPhone(tester);
      final s = RiderService()
        ..offerOpen = false
        ..parcel = true;
      await s.show(tester);
      void words(List<String> shown) {
        for (final text in shown) {
          expect(find.text(text), findsOneWidget, reason: text);
        }
        for (final wrong in ['المحل', 'العميل', 'للعميل']) {
          expect(find.textContaining(wrong), findsNothing, reason: wrong);
        }
      }

      words([
        'رايح للراسل',
        'استلم من الراسل',
        '1 استلم الطرد',
        '2 سلّم الطرد',
        'استلم الطرد من الراسل',
      ]);
      s.paid = true; // Picked up from the sender.
      await s.refresh(tester);
      words([
        'رايح للمستلم',
        'تسليم الطرد • \u2068منى\u2069',
        '2 سلّم الطرد',
        'سلّم الطرد بالكود',
      ]);
      s.returning = true;
      await s.refresh(tester);
      words([
        'راجع للراسل',
        'رجوع الطرد للراسل',
        '2 رجّع الطرد للراسل',
        'رجّع الطرد بالكود',
      ]);
      expect(find.textContaining('مستلم'), findsNothing);
      // The same words on the list of offers and in the stops.
      await press(tester, find.byTooltip('الطلبات والعروض'));
      expect(find.text('2 رجّع الطرد للراسل'), findsOneWidget);
      await press(tester, find.textContaining('باقي 1'));
      expect(find.text('رجوع الطرد للراسل'), findsNWidgets(2));
      await s.close(tester);
    },
  );

  testWidgets('the parcel trip fits a 320 px phone at text size 2', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 700);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final s = RiderService()
      ..offerOpen = false
      ..parcel = true
      ..returning = true;
    await s.show(tester, map: true);
    expect(tester.takeException(), isNull);
    // None of the map's round buttons covers the way back to the list.
    expect(find.byTooltip('الطلبات والعروض').hitTestable(), findsOneWidget);
    await press(tester, find.byTooltip('الطلبات والعروض'));
    expect(tester.takeException(), isNull);
    expect(find.byType(FlutterMap), findsNothing);
    await s.close(tester);
  });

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
