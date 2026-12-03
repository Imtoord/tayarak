import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Widget app(Widget child) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);
void main() {
  testWidgets(
    'original Rider receipt history opens without an active assignment or location request',
    (tester) async {
      final calls = <String>[];
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          calls.add(r.url.path);
          if (r.url.path.endsWith('login')) {
            return response({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (r.url.path.endsWith('me')) {
            return response({
              'id': 'original-rider',
              'displayName': 'مندوب تجريبي',
              'role': 'RIDER',
            });
          }
          if (r.url.path.endsWith('finance/beneficiary/attempts')) {
            return response({
              'items': [],
              'nextBefore': null,
              'isSandbox': true,
              'verifiedFunds': false,
              'financialPosting': false,
            });
          }
          if (r.url.path.endsWith('self')) {
            return response({
              'activeMasterOrderCount': 0,
              'rider': {'status': 'SUSPENDED', 'online': false},
              'offers': [],
            });
          }
          return response({'route': null, 'geometryState': 'NO_ROUTE'});
        }),
      );
      await api.login(
        '+19950000000000',
        'synthetic test password',
        requiredRole: 'RIDER',
      );
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await tester.pumpAndSettle();
      final link = find.text('استلام مستحقات البضاعة • تجريبي');
      await tester.scrollUntilVisible(link, 200);
      await tester.tap(link);
      await tester.pumpAndSettle();
      expect(find.text('استلام مستحقات البضاعة'), findsOneWidget);
      expect(
        find.text('مفيش مستحقات ظاهرة في الصفحة الحالية.'),
        findsOneWidget,
      );
      expect(
        calls.any((path) => path.endsWith('finance/beneficiary/attempts')),
        true,
      );
      expect(
        calls.any(
          (path) => path.contains('location') || path.endsWith('accept'),
        ),
        false,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets(
    'accepted rider route comes from server and app never sends device location',
    (tester) async {
      var accepted = false;
      var revoked = false;
      final calls = <String>[];
      final api = TayarakApi(
        base: Uri.parse('https://api.example.com/api/'),
        transport: MockClient((request) async {
          calls.add(request.url.path);
          if (request.url.path.endsWith('custody-capabilities')) {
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
          if (revoked && request.url.path.endsWith('rider/route')) {
            return http.Response('{}', 403);
          }
          if (request.url.path.endsWith('login')) {
            return response({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (request.url.path.endsWith('me')) {
            return response({
              'id': 'synthetic-rider',
              'displayName': 'مندوب تجريبي',
              'role': 'RIDER',
            });
          }
          if (request.url.path.endsWith('accept')) {
            expect(request.headers['Idempotency-Key'], isNotEmpty);
            expect(jsonDecode(request.body), <String, dynamic>{});
            accepted = true;
            return response({'routeId': 'route-1'});
          }
          if (request.url.path.endsWith('self')) {
            return response({
              'activeMasterOrderCount': accepted ? 1 : 0,
              'rider': {'status': 'ACTIVE', 'online': true},
              'offers': accepted
                  ? []
                  : [
                      {
                        'id': 'offer-1',
                        'job': {'orderId': 'order-1'},
                        'expiresAt': DateTime.now()
                            .add(const Duration(minutes: 5))
                            .toIso8601String(),
                      },
                    ],
            });
          }
          return response(
            accepted
                ? {
                    'geometryState': 'DISABLED',
                    'route': {
                      'id': 'route-1',
                      'version': 1,
                      'isFrozen': false,
                      'mode': 'SANDBOX',
                      'activeMasterOrderCount': 1,
                      'maxOrders': 3,
                      'riderLocation': null,
                      'geometry': null,
                      'stops': [
                        {
                          'key': 'pickup-1',
                          'orderId': 'order-1',
                          'kind': 'PICKUP',
                          'lat': 27,
                          'lng': 31,
                        },
                        {
                          'key': 'drop-1',
                          'orderId': 'order-1',
                          'kind': 'DROPOFF',
                          'lat': 27.001,
                          'lng': 31.001,
                        },
                      ],
                    },
                  }
                : {'route': null, 'geometryState': 'NO_ROUTE'},
          );
        }),
      );
      await api.login(
        '+10000000000000',
        'synthetic test password',
        requiredRole: 'RIDER',
      );
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('مفيش رحلة مقبولة حاليًا'),
        150,
      );
      expect(find.text('مفيش رحلة مقبولة حاليًا'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('قبول العرض'), 200);
      await tester.pumpAndSettle();
      await tester.tap(find.text('قبول العرض'));
      await tester.pumpAndSettle();
      expect(accepted, true);
      expect(calls.where((path) => path.endsWith('rider/location')), isEmpty);
      await tester.drag(find.byType(ListView), const Offset(0, 1800));
      await tester.pumpAndSettle();
      expect(find.text('سجل استلام الفروع • تجريبي'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.text('SANDBOX • بيانات طلبات تجريبية على الخادم'),
        150,
      );
      expect(
        find.text('SANDBOX • بيانات طلبات تجريبية على الخادم'),
        findsOneWidget,
      );
      await tester.scrollUntilVisible(
        find.textContaining('طبقة الشوارع مش معدّة'),
        150,
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('طبقة الشوارع مش معدّة'), findsOneWidget);
      // The map consumes drags over its center. Move the parent list, rather
      // than panning that map while searching for a lazily built control.
      final position = tester
          .state<ScrollableState>(
            find
                .descendant(
                  of: find.byType(ListView),
                  matching: find.byType(Scrollable),
                )
                .first,
          )
          .position;
      position.jumpTo(position.maxScrollExtent);
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('سجلات الاستلام السابقة • عرض فقط'),
        -120,
      );
      expect(find.text('سجلات الاستلام السابقة • عرض فقط'), findsOneWidget);
      revoked = true;
      position.jumpTo(0);
      await tester.pumpAndSettle();
      await tester.tap(find.text('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      expect(find.textContaining('طبقة الشوارع مش معدّة'), findsNothing);
      expect(find.text('سجل استلام الفروع • تجريبي'), findsNothing);
      expect(find.text('سجلات الاستلام السابقة • عرض فقط'), findsNothing);
      expect(
        find.text('SANDBOX • بيانات طلبات تجريبية على الخادم'),
        findsNothing,
      );
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
      api.close();
    },
  );
  testWidgets(
    'Rider dashboard must discard previous-account private work after reauthentication',
    (tester) async {
      var generation = 0;
      final api = TayarakApi(
        base: Uri.parse('https://synthetic.example/api/'),
        transport: MockClient((r) async {
          if (r.url.path.endsWith('login')) {
            generation++;
            return response({
              'accessToken': 'A' * 43,
              'expiresAt': DateTime.now()
                  .add(const Duration(hours: 1))
                  .toIso8601String(),
            });
          }
          if (r.url.path.endsWith('me')) {
            return response({
              'id': 'rider-$generation',
              'displayName': 'مندوب تجريبي $generation',
              'role': 'RIDER',
            });
          }
          if (r.url.path.endsWith('logout')) return http.Response('', 204);
          if (r.url.path.endsWith('custody-capabilities')) {
            return response({
              'protocolVersion': 1,
              'isSandboxOnly': true,
              'role': 'RIDER',
              'historyEnabled': false,
              'merchantDeclarationEnabled': false,
              'riderAcknowledgementEnabled': false,
              'realCustodyEnabled': false,
              'financialMovement': false,
              'providerRequestSent': false,
            });
          }
          if (r.url.path.endsWith('delivery-capabilities')) {
            return http.Response('{}', 404);
          }
          if (r.url.path.endsWith('self')) {
            return response({
              'activeMasterOrderCount': generation == 1 ? 2 : 0,
              'rider': {'status': 'ACTIVE', 'online': false},
              'offers': [],
            });
          }
          return response({'route': null, 'geometryState': 'NO_ROUTE'});
        }),
      );
      addTearDown(api.close);
      await api.login(
        '+19950000000000',
        'synthetic test password',
        requiredRole: 'RIDER',
      );
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('تحديث الرحلة والعروض'));
      await tester.tap(find.text('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      expect(find.textContaining('طلبات نشطة: 2'), findsOneWidget);
      await api.logout();
      await api.login(
        '+19950000000001',
        'synthetic test password',
        requiredRole: 'RIDER',
      );
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await tester.pumpAndSettle();
      expect(find.textContaining('طلبات نشطة: 2'), findsNothing);
      expect(tester.takeException(), null);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
