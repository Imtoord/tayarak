import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/live_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

Map<String, dynamic> route(String mode) => {
  'geometryState': 'DISABLED',
  'route': {
    'id': 'route-1',
    'version': 1,
    'isFrozen': false,
    'mode': mode,
    'activeMasterOrderCount': 1,
    'maxOrders': 3,
    'riderLocation': null,
    'geometry': null,
    'stops': [
      {
        'key': 'pickup-1',
        'orderId': 'order-1',
        'kind': 'PICKUP',
        'lat': 27.556,
        'lng': 30.8085,
      },
      {
        'key': 'drop-1',
        'orderId': 'order-1',
        'kind': 'DROPOFF',
        'lat': 27.557,
        'lng': 30.809,
      },
    ],
  },
};

Future<void> showTrip(WidgetTester tester, String mode) async {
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
          'activeMasterOrderCount': 1,
          'rider': {'status': 'ACTIVE', 'online': true},
          'offers': [],
        });
      }
      if (path.endsWith('rider/route')) return response(route(mode));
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
    'a real cash trip sends "pay the shop" to the real-orders screen, not the sandbox one',
    (tester) async {
      await showTrip(tester, 'LIVE');
      final pay = find.widgetWithText(FilledButton, 'ادفع واستلم من المحل');
      await tester.scrollUntilVisible(
        pay,
        150,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('استلام البضاعة من المحل'), findsNothing);
      expect(find.text('طلبات تجريبية'), findsNothing);
      // The bottom bar can cover the button in the test window: press it directly.
      tester.widget<FilledButton>(pay).onPressed!();
      await tester.pumpAndSettle();
      expect(find.byType(RiderLiveScreen), findsOneWidget);
    },
  );
  testWidgets('a synthetic trip keeps its sandbox entries', (tester) async {
    await showTrip(tester, 'SANDBOX');
    final pay = find.widgetWithText(OutlinedButton, 'دفع تمن البضاعة للمحل');
    await tester.scrollUntilVisible(
      pay,
      150,
      scrollable: find.byType(Scrollable).first,
    );
    expect(pay, findsOneWidget);
  });
}
