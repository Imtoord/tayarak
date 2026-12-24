import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/rider_design.dart';

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// The practice service's answer to what is on for this Rider.
Json custody({required bool historyEnabled}) => {
  'protocolVersion': 1,
  'isSandboxOnly': true,
  'role': 'RIDER',
  'historyEnabled': historyEnabled,
  'merchantDeclarationEnabled': false,
  'riderAcknowledgementEnabled': historyEnabled,
  'realCustodyEnabled': false,
  'financialMovement': false,
  'providerRequestSent': false,
};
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
          if (r.url.path.endsWith('custody-capabilities')) {
            return response(custody(historyEnabled: true));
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
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      // Design v4: «أرباحي» shows earnings only; the money links moved to «حسابي».
      // Design v5: the Rider's money screens are under «حساباتك» on «فلوسي».
      await tester.tap(find.text('فلوسي'));
      await tester.pumpAndSettle();
      final link = find.text('فلوس بضاعة راجعة لك من طيارك');
      await tester.dragUntilVisible(
        link,
        find.byType(ListView),
        const Offset(0, -150),
      );
      // The bottom bar can cover the last row in the test window: press it directly.
      tester
          .widget<KitRow>(
            find.ancestor(of: link, matching: find.byType(KitRow)),
          )
          .onTap!();
      await tester.pumpAndSettle();
      expect(find.text('فلوس بضاعة راجعة لك'), findsOneWidget);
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
  for (final on in [false, true]) {
    testWidgets(
      'the rows of the practice money show only where that service is on: $on',
      (tester) async {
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
                'id': 'rider',
                'displayName': 'مندوب تجريبي',
                'role': 'RIDER',
              });
            }
            if (path.endsWith('custody-capabilities')) {
              return response(custody(historyEnabled: on));
            }
            if (path.endsWith('self')) {
              return response({
                'activeMasterOrderCount': 0,
                'rider': {'status': 'ACTIVE', 'online': false},
                'offers': [],
              });
            }
            if (path.endsWith('rider/route')) {
              return response({'route': null, 'geometryState': 'NO_ROUTE'});
            }
            return http.Response('{}', 404);
          }),
        );
        tester.view.physicalSize = const Size(800, 3200);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        await api.login(
          '+10000000000',
          'synthetic test password',
          requiredRole: 'RIDER',
        );
        await tester.pumpWidget(app(ConnectedRider(client: api)));
        await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
        await tester.pumpAndSettle();
        final shown = on ? findsOneWidget : findsNothing;
        await tester.tap(find.text('فلوسي'));
        await tester.pumpAndSettle();
        for (final row in [
          'حساباتك',
          'حسابي مع طيارك',
          'فلوس بضاعة طلباتك',
          'فلوس بضاعة راجعة لك من طيارك',
        ]) {
          expect(find.text(row), shown, reason: row);
        }
        await tester.tap(find.text('حسابي'));
        await tester.pumpAndSettle();
        expect(find.text('مرتجعات معاك'), shown);
        expect(find.text('كشف حسابي'), findsOneWidget);
        expect(find.text('طلباتي الشغالة'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
        api.close();
      },
    );
  }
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
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      // Design v5: offers on «الطلبات»; accepting one opens the trip's map there.
      await tester.scrollUntilVisible(find.text('اقبل الطلب'), 200);
      await tester.pumpAndSettle();
      await tester.tap(find.text('اقبل الطلب'));
      await tester.pumpAndSettle();
      expect(accepted, true);
      expect(calls.where((path) => path.endsWith('rider/location')), isEmpty);
      // Accepting opens the trip's map at once (owner, 2026-12-17), with the step's card under it.
      expect(find.byType(FlutterMap), findsOneWidget);
      for (final shown in [
        find.textContaining('الخريطة من غير شوارع'),
        find.text('دفع تمن البضاعة للمحل'),
        find.text('استلام البضاعة من المحل'),
        find.text('طلبات تجريبية'),
      ]) {
        await tester.ensureVisible(shown);
        expect(shown, findsOneWidget);
      }
      await tester.tap(find.text('حسابي'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('استلامات سابقة'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('استلامات سابقة'), findsOneWidget);
      revoked = true;
      await tester.tap(find.text('الطلبات'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      expect(find.textContaining('الخريطة من غير شوارع'), findsNothing);
      expect(find.text('استلام البضاعة من المحل'), findsNothing);
      expect(find.text('استلامات سابقة'), findsNothing);
      expect(find.text('طلبات تجريبية'), findsNothing);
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
      await tester.ensureVisible(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.tap(find.byTooltip('تحديث الرحلة والعروض'));
      await tester.pumpAndSettle();
      expect(find.textContaining('طلبات معاك: 2'), findsOneWidget);
      await api.logout();
      await api.login(
        '+19950000000001',
        'synthetic test password',
        requiredRole: 'RIDER',
      );
      await tester.pumpWidget(app(ConnectedRider(client: api)));
      await tester.pumpAndSettle();
      expect(find.textContaining('طلبات معاك: 2'), findsNothing);
      expect(tester.takeException(), null);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
