// QA 1.0.0 Rider app fixes (docs/qa/QA_1.0.0_APPS.md): B3 (position after the background), B10 (read again when back
// in front) and the online row of B12. All positions are synthetic; no device or GPS is used.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/device_position.dart';
import 'package:tayarak_rider/rider_anything.dart';

import 'anything_test.dart' show host, reply, request, rider;

import 'device_position_test.dart' show FakeSource, at, begun;
import 'pages.dart';

http.Response response(dynamic value) => http.Response(
  jsonEncode(value),
  200,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

/// Counts Android's permission prompts.
class CountingSource extends FakeSource {
  CountingSource({super.permission});
  int prompts = 0;
  @override
  Future<LocationPermission> requestPermission() async {
    prompts++;
    return super.requestPermission();
  }
}

class Service {
  Service({this.online = false});
  bool online;
  int selfReads = 0;
  final sent = <Object?>[];
  final availability = <Object?>[];

  late final api = TayarakApi(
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
        selfReads++;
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

  Future<void> signIn() => api.login(
    '+19950000000001',
    'synthetic test password',
    requiredRole: 'RIDER',
  );
}

Widget riderApp(TayarakApi api, PositionSource gps) => MaterialApp(
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: ConnectedRider(client: api, positionSource: gps),
);

void backgroundAndBack(WidgetTester tester) {
  for (final state in [
    AppLifecycleState.inactive,
    AppLifecycleState.hidden,
    AppLifecycleState.paused,
    AppLifecycleState.hidden,
    AppLifecycleState.inactive,
    AppLifecycleState.resumed,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
}

void main() {
  group('B3: position sharing', () {
    test('keeps Android\'s foreground service with a visible notification while online', () async {
      final gps = FakeSource()..first = at(27.18, 31.18);
      final device = DevicePosition((_, _) async {}, source: gps);
      expect(await device.start(), isNull);
      final settings = gps.settings! as AndroidSettings;
      expect(settings.foregroundNotificationConfig, isNotNull);
      expect(settings.foregroundNotificationConfig!.setOngoing, isTrue);
      await device.stop();
    });

    test('restarting by itself never shows Android\'s prompt, and sendNow passes the 30-second limit once', () async {
      final denied = CountingSource(permission: LocationPermission.denied);
      final sent = <String>[];
      final quiet = DevicePosition(
        (lat, lng) async => sent.add('$lat'),
        source: denied,
      );
      expect(await quiet.start(ask: false), isNotNull);
      expect(denied.prompts, 0);
      expect(quiet.running, isFalse);

      final gps = FakeSource()..first = at(27.18, 31.18);
      var now = DateTime.utc(2026, 12, 12, 8);
      final device = DevicePosition(
        (lat, lng) async => sent.add('$lat'),
        source: gps,
        clock: () => now,
      );
      expect(await begun(device, ask: false), isNull);
      expect(sent, ['27.18'], reason: 'the first fix');
      now = now.add(const Duration(seconds: 5));
      gps.first = at(27.19, 31.18);
      await device.sendNow();
      expect(sent, ['27.18', '27.19'], reason: 'sent at once on return');
      await device.stop();
      await device.sendNow();
      expect(sent, hasLength(2), reason: 'nothing once stopped');
    });
  });

  testWidgets(
    'B3 + B10: back in front while online, the Rider is read again and the position flows without tapping «ابعت موقعي»',
    (tester) async {
      final service = Service(online: true);
      await service.signIn();
      final gps = CountingSource()..first = at(27.5556, 30.8081);
      await tester.pumpWidget(riderApp(service.api, gps));
      await tester.pumpAndSettle();
      await readPage(tester);
      await tester.pumpAndSettle();
      expect(service.sent, isNotEmpty, reason: 'by itself, on opening');
      // Android stops the app's sharing: online on the service, nothing sent from here.
      gps.fixes.addError(Exception('stopped'));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      expect(find.textContaining('موقعك مش بيتبعت'), findsOneWidget);
      final reads = service.selfReads, stopped = service.sent.length;

      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      expect(service.selfReads, greaterThan(reads), reason: 'read at once');
      expect(
        service.sent.length,
        greaterThan(stopped),
        reason: 'a position reached the service',
      );
      expect(gps.prompts, 0, reason: 'no permission prompt on its own');
      expect(find.textContaining('موقعك مش بيتبعت'), findsNothing);

      // Back again while sharing runs: one position at once, past the 30-second limit.
      final before = service.sent.length;
      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      expect(service.sent.length, before + 1);

      await tester.pumpWidget(const SizedBox());
      await gps.fixes.close();
      await gps.status.close();
    },
  );

  testWidgets(
    'B3: without the permission, coming back leaves the notice and «ابعت موقعي», with no prompt',
    (tester) async {
      final service = Service(online: true);
      await service.signIn();
      final gps = CountingSource(permission: LocationPermission.denied);
      await tester.pumpWidget(riderApp(service.api, gps));
      await tester.pumpAndSettle();
      await readPage(tester);
      await tester.pumpAndSettle();
      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      expect(gps.prompts, 0);
      expect(service.sent, isEmpty);
      expect(find.textContaining('موقعك مش بيتبعت'), findsOneWidget);
      expect(find.text('ابعت موقعي'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await gps.fixes.close();
      await gps.status.close();
    },
  );

  testWidgets(
    'a phone that gives a faked position tells the Rider, who would wait for nothing',
    (tester) async {
      final service = Service();
      await service.signIn();
      final gps = FakeSource()..first = at(27.5556, 30.8081, mocked: true);
      await tester.pumpWidget(riderApp(service.api, gps));
      await tester.pumpAndSettle();
      await readPage(tester);
      await tester.pumpAndSettle();
      await switchWork(tester);
      expect(service.online, isTrue);
      expect(service.sent, isEmpty);
      await openTab(tester, 'الطلبات');
      expect(find.textContaining('موقع وهمي'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await gps.fixes.close();
      await gps.status.close();
    },
  );

  testWidgets(
    'B12: a tap on «مش متصل» toggles the switch, and the row is one switch for a screen reader',
    (tester) async {
      final semantics = tester.ensureSemantics();
      final service = Service();
      await service.signIn();
      final gps = FakeSource(permission: LocationPermission.denied)
        ..first = at(27.5556, 30.8081)
        ..answerPermission = LocationPermission.whileInUse;
      await tester.pumpWidget(riderApp(service.api, gps));
      await tester.pumpAndSettle();
      await readPage(tester);
      await tester.pumpAndSettle();
      await openTab(tester, 'حسابي');
      expect(
        tester.getSemantics(find.text('مش متصل')).id,
        tester.getSemantics(find.byType(Switch)).id,
        reason: 'the words and the switch are one node',
      );
      expect(
        tester
            .getSize(
              find
                  .ancestor(
                    of: find.text('مش متصل'),
                    matching: find.byType(InkWell),
                  )
                  .first,
            )
            .height,
        greaterThanOrEqualTo(48),
      );
      await tester.tap(find.text('مش متصل'));
      await tester.pumpAndSettle();
      expect(find.text('نشارك موقعك وانت بتستقبل عروض؟'), findsOneWidget);
      await tester.tap(find.text('موافق، اتصل'));
      await tester.pumpAndSettle();
      expect(service.availability, [true]);
      expect(find.text('متصل • مستني طلبات'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      await gps.fixes.close();
      await gps.status.close();
      semantics.dispose();
    },
  );

  testWidgets(
    'B10: a request cancelled while the app was in the background shows as cancelled when it comes back',
    (tester) async {
      var status = 'ACCEPTED';
      var reads = 0;
      final api = await rider((r) async {
        if (r.method == 'GET' && r.url.path.endsWith('any-1')) {
          reads++;
          return reply(request(status, version: reads + 1));
        }
        return reply({});
      }, []);
      await tester.pumpWidget(
        host(
          RiderAnythingOrderScreen(
            api: api,
            order: AnythingOrder.fromJson(request('ACCEPTED')),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(reads, 1);
      status = 'CANCELLED';
      backgroundAndBack(tester);
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(find.textContaining('اتلغى'), findsWidgets);
      await tester.pumpWidget(const SizedBox());
    },
  );
}
