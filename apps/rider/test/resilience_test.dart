import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:material_ui/material_ui.dart';

import 'connected_test.dart' show app, response;

Json trip() => {
  'geometryState': 'DISABLED',
  'route': {
    'id': 'route',
    'version': 1,
    'mode': 'SANDBOX',
    'activeMasterOrderCount': 1,
    'maxOrders': 3,
    'isFrozen': false,
    'geometry': null,
    'riderLocation': null,
    'stops': [
      {
        'key': 'order-a',
        'kind': 'DROPOFF',
        'orderId': 'order-a',
        'lat': 27.0,
        'lng': 31.0,
      },
    ],
  },
};

void main() {
  testWidgets('an expired offer or a failed map never hides the current trip', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 4000);
    addTearDown(tester.view.reset);
    var routeStatus = 200, open = true;
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((request) async {
        final path = request.url.path;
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
            'id': 'rider',
            'displayName': 'مندوب',
            'role': 'RIDER',
          });
        }
        if (path.endsWith('accept')) {
          open = false;
          return http.Response('{}', 409);
        }
        if (path.endsWith('rider/self')) {
          return response({
            'activeMasterOrderCount': 1,
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': [
              if (open)
                {
                  'id': 'offer',
                  'job': {'orderId': 'order-b'},
                  'expiresAt': DateTime.now()
                      .add(const Duration(minutes: 4))
                      .toIso8601String(),
                },
            ],
          });
        }
        if (path.endsWith('rider/route')) {
          return routeStatus == 200
              ? response(trip())
              : http.Response('{}', routeStatus);
        }
        return http.Response('{}', 404);
      }),
    );
    await api.login('+10000000000', 'test password 1', requiredRole: 'RIDER');
    await tester.pumpWidget(app(ConnectedRider(client: api)));
    await tester.tap(find.text('تحديث الرحلة والعروض'));
    await tester.pumpAndSettle();
    expect(find.text('سلّم للعميل'), findsOneWidget);

    routeStatus = 429;
    await tester.tap(find.text('تحديث الرحلة والعروض'));
    await tester.pumpAndSettle();
    expect(find.text('سلّم للعميل'), findsOneWidget);
    expect(find.textContaining('المسار ماتحدثش'), findsOneWidget);
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, 'قبول العرض'))
          .onPressed,
      isNotNull,
    );

    routeStatus = 200;
    await tester.tap(find.text('قبول العرض'));
    await tester.pumpAndSettle();
    expect(find.textContaining('البيانات اتغيّرت'), findsOneWidget);
    expect(find.text('قبول العرض'), findsNothing);
    expect(find.text('سلّم للعميل'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    api.close();
  });
}
