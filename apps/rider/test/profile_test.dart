import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/rider_anything.dart';

import 'anything_test.dart' show request;
import 'connected_test.dart' show response;

/// «حسابي» in each state the owner's design shows: the right chip and the one notice.
void main() {
  Future<void> show(
    WidgetTester t, {
    String status = 'ACTIVE',
    bool awaiting = false,
    Map<String, Object?> photo = const {'inUse': true},
    bool overdue = false,
    http.Response? Function(String path)? more,
  }) async {
    t.view.physicalSize = const Size(1170, 4000);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((http.Request request) async {
        final path = request.url.path;
        final answer = more?.call(path);
        if (answer != null) return answer;
        if (path.endsWith('login')) {
          return response({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (path.endsWith('auth/me')) {
          return response({
            'id': 'rider',
            'displayName': 'محمد عبد الرحمن',
            'role': 'RIDER',
          });
        }
        if (path.endsWith('auth/account')) {
          return response({
            'phone': '+201001234567',
            'displayName': 'محمد عبد الرحمن',
            'role': 'RIDER',
            'sessions': [],
          });
        }
        if (path.endsWith('rider/self')) {
          return response({
            'activeMasterOrderCount': 0,
            'awaitingApproval': awaiting,
            'rider': {
              'status': status,
              'online': false,
              'vehicleType': 'MOTORCYCLE',
            },
            'offers': [],
          });
        }
        if (path.endsWith('rider/route')) {
          return response({'route': null, 'geometryState': 'NO_ROUTE'});
        }
        if (path.endsWith('rider/photo/status')) return response(photo);
        if (path.endsWith('live/rider/statement')) {
          return response({
            'period': 'WEEK',
            'periodStart': '2026-12-12T22:00:00Z',
            'periodEnd': '2026-12-19T22:00:00Z',
            'position': <String, Object?>{},
            'rows': [],
            'commissionDue': {'overdue': overdue, 'dueDays': 7},
          });
        }
        return http.Response('{}', 503);
      }),
    );
    addTearDown(api.close);
    await api.login(
      '+10000000000',
      'synthetic password',
      requiredRole: 'RIDER',
    );
    await t.pumpWidget(
      MaterialApp(
        theme: tayarakTheme(),
        home: ConnectedRider(client: api),
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('تحديث الرحلة والعروض'));
    await t.pumpAndSettle();
    await t.tap(find.text('حسابي'));
    await t.pumpAndSettle();
  }

  testWidgets('active: the chip, the phone and the vehicle, no notice', (
    t,
  ) async {
    await show(t);
    expect(find.text('حساب شغّال'), findsOneWidget);
    expect(find.text('+201001234567'), findsOneWidget);
    expect(find.text('موتوسيكل'), findsOneWidget);
    expect(find.text('كشف حسابي'), findsOneWidget);
    expect(find.text('الإدارة موقفة حسابك عن العروض'), findsNothing);
  });

  testWidgets('waiting for approval: says so and hides money', (t) async {
    await show(t, status: 'INACTIVE', awaiting: true);
    expect(find.text('مستني موافقة الإدارة'), findsOneWidget);
    expect(find.text('حسابك اتعمل ومستني الموافقة'), findsOneWidget);
    expect(find.text('كشف حسابي'), findsNothing);
  });

  testWidgets('paused by staff: the notice with support', (t) async {
    await show(t, status: 'SUSPENDED');
    expect(find.text('موقوف عن العروض'), findsOneWidget);
    expect(find.text('الإدارة موقفة حسابك عن العروض'), findsOneWidget);
    expect(find.text('كلّم المساعدة'), findsOneWidget);
  });

  testWidgets('commission overdue: the chip and the statement button', (
    t,
  ) async {
    await show(t, overdue: true);
    expect(find.text('عمولة متأخرة'), findsOneWidget);
    expect(find.text('افتح كشف حسابك'), findsOneWidget);
  });

  testWidgets('photo refused and photo in review', (t) async {
    await show(t, photo: {'inUse': false, 'refusedBecause': 'الوش مش واضح'});
    expect(find.text('الصورة اترفضت'), findsNWidgets(2));
    expect(find.text('السبب: الوش مش واضح'), findsOneWidget);
    expect(find.text('اترفضت • صوّر من جديد'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    await show(
      t,
      photo: {'inUse': true, 'waitingSince': '2026-12-17T08:00:00Z'},
    );
    expect(find.text('الصورة بتتراجع'), findsOneWidget);
    expect(find.text('صورتك الجديدة بتتراجع'), findsOneWidget);
  });

  testWidgets(
    'a notice about «اطلب أي حاجة» opens the request this Rider holds, or the nearby ones',
    (t) async {
      var status = 'ACCEPTED';
      await show(
        t,
        more: (path) => switch (path) {
          '/api/notifications' => response({
            'items': [
              {
                'id': 'n1',
                'kind': 'ANYTHING_BUDGET_ANSWERED',
                'resourceType': 'ANYTHING',
                'anythingOrderId': 'any-1',
                'title': 'العميل ردّ على طلب زيادة حد المشتريات',
                'read': true,
                'createdAt': '2026-12-17T13:05:00.000Z',
              },
            ],
            'nextBefore': null,
          }),
          '/api/anything/orders/any-1' => response(request(status)),
          '/api/anything/rider/board' => response({
            'reason': null,
            'mine': [],
            'open': [],
          }),
          _ => null,
        },
      );
      await t.tap(find.text('الإشعارات'));
      await t.pumpAndSettle();
      final notice = find.text('العميل ردّ على طلب زيادة حد المشتريات');
      await t.tap(notice);
      await t.pumpAndSettle();
      expect(find.byType(RiderAnythingOrderScreen), findsOneWidget);
      Navigator.of(t.element(find.byType(RiderAnythingOrderScreen))).pop();
      await t.pumpAndSettle();
      status = 'OPEN';
      await t.tap(notice);
      await t.pumpAndSettle();
      expect(find.byType(RiderAnythingOrderScreen), findsNothing);
      expect(find.byType(RiderAnythingScreen), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );
}
