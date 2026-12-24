import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';

import 'device_position_test.dart' show FakeSource, at;
import 'qa_1_0_0_test.dart' show Service, riderApp;
import 'resilience_test.dart' show RiderService;

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

void main() {
  testWidgets(
    'going online sends the first GPS fix and keeps sharing (it used to stop itself before the state was read)',
    (tester) async {
      var online = false;
      final sent = <Object?>[], availability = <Object?>[];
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
          if (path.endsWith('rider/availability')) {
            final body = jsonDecode(r.body) as Map<String, dynamic>;
            availability.add(body['online']);
            online = body['online'] == true;
            return response({'online': online});
          }
          if (path.endsWith('rider/location')) {
            sent.add(jsonDecode(r.body));
            return response({'accepted': true});
          }
          if (path.endsWith('self')) {
            return response({
              'activeMasterOrderCount': 0,
              'rider': {'status': 'ACTIVE', 'online': online},
              'offers': [],
            });
          }
          if (path.endsWith('finance/beneficiary/attempts')) {
            return response({
              'items': [],
              'nextBefore': null,
              'isSandbox': true,
              'verifiedFunds': false,
              'financialPosting': false,
            });
          }
          return response({'route': null, 'geometryState': 'NO_ROUTE'});
        }),
      );
      await api.login(
        '+19950000000001',
        'synthetic test password',
        requiredRole: 'RIDER',
      );
      final gps = FakeSource()..first = at(27.5556, 30.8081);
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ar'),
          supportedLocales: const [Locale('ar')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: ConnectedRider(client: api, positionSource: gps),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      await tester.tap(find.text('موافق، اتصل'));
      await tester.pumpAndSettle();
      expect(availability, [true], reason: 'online once, never switched off');
      expect(sent, hasLength(1), reason: 'the first fix reached the service');
      expect(find.text('متصل • مستني طلبات'), findsOneWidget);
      expect(
        find.textContaining('موقعك مش بيتبعت'),
        findsNothing,
        reason: 'sharing is still running',
      );
      await gps.fixes.close();
      await gps.status.close();
    },
  );

  testWidgets(
    'only the approximate place: the reception does not stay on, and the reason says what to switch on',
    (tester) async {
      final service = Service();
      await service.signIn();
      final gps = FakeSource()
        ..first = at(27.5556, 30.8081)
        ..approximate = true;
      await tester.pumpWidget(riderApp(service.api, gps));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      // It is not the permission the work needs.
      expect(find.text('ابدأ الشغل واسمح بالموقع'), findsOneWidget);
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      await tester.tap(find.text('موافق، اتصل'));
      await tester.pumpAndSettle();
      expect(gps.asked, 1, reason: 'asked once more for the precise one');
      expect(service.availability, [true, false]);
      expect(service.sent, isEmpty);
      expect(find.textContaining('«الموقع الدقيق»'), findsOneWidget);
      gps.chosen = false;
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      await tester.tap(find.text('موافق، اتصل'));
      await tester.pumpAndSettle();
      expect(service.online, isTrue);
      expect(service.sent, hasLength(1));
      expect(find.textContaining('«الموقع الدقيق»'), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await gps.fixes.close();
      await gps.status.close();
    },
  );

  testWidgets(
    'switching the reception off with an order in hand says who no longer sees the Rider',
    (tester) async {
      final s = RiderService();
      await s.show(tester);
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(find.text('تقفل استقبال العروض؟'), findsOneWidget);
      expect(
        find.textContaining('مكانك مش هيبان للعميل ولا على الخريطة'),
        findsOneWidget,
      );
      await tester.tap(find.text('رجوع'));
      await tester.pumpAndSettle();
      await s.close(tester);
    },
  );
}
