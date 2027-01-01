import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image/image.dart' as img;
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/rider_kit.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/rider_anything.dart';

import 'anything_test.dart' show request;
import 'connected_test.dart' show response;
import 'pages.dart';

/// «حسابي» in each state the owner's design shows: the right chip and the one notice.
void main() {
  Future<void> show(
    WidgetTester t, {
    String status = 'ACTIVE',
    bool awaiting = false,
    Map<String, Object?> photo = const {'inUse': true},
    bool overdue = false,
    FutureOr<http.Response?> Function(String path)? more,
  }) async {
    t.view.physicalSize = const Size(1170, 4000);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient((http.Request request) async {
        final path = request.url.path;
        final answer = await more?.call(path);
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
    await readPage(t);
    await t.pumpAndSettle();
    await t.tap(find.text('حسابي'));
    await t.pumpAndSettle();
  }

  testWidgets('active: the chip, the phone and the vehicle, no notice', (
    t,
  ) async {
    await show(t);
    expect(find.text('حساب شغّال'), findsOneWidget);
    expect(find.text('01001234567'), findsOneWidget);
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

  /// A rating of 4.8 and 23 of 25 offers accepted.
  final month = <String, Object?>{
    'period': {'from': '2026-11-24', 'to': '2026-12-23', 'days': 30},
    'completedDeliveries': 23,
    'offers': {
      'received': 25,
      'accepted': 23,
      'rejected': 2,
      'expired': 0,
      'revoked': 0,
      'open': 0,
      'acceptanceRateBps': 9200,
    },
    'onTime': {'eligible': 0, 'reason': 'NO_DATA'},
    'deliveryDuration': {'samples': 0, 'reason': 'NO_DATA'},
    'failedDeliveryRate': {'reason': 'NO_DATA'},
    'rating': {'average': 4.8, 'count': 12},
  };
  final face = http.Response.bytes(
    img.encodeJpg(img.Image(width: 8, height: 8)),
    200,
    headers: {'content-type': 'image/jpeg'},
  );
  final photo = find.byWidgetPredicate(
    (widget) =>
        widget is Image && widget.semanticLabel == 'صورتك اللي العميل بيشوفها',
  );

  testWidgets('a network that is away takes nothing off «حسابي»', (t) async {
    var away = false;
    await show(
      t,
      more: (path) {
        if (away) throw http.ClientException('no network');
        return switch (path) {
          '/api/rider/performance' => response(month),
          '/api/rider/photo' => face,
          _ => null,
        };
      },
    );
    void expectAll(String when) {
      for (final known in ['01001234567', '★ 4.8', '92%', 'اتقبلت']) {
        expect(find.text(known), findsOneWidget, reason: '$known $when');
      }
      expect(photo, findsOneWidget, reason: when);
    }

    expectAll('with the network');
    away = true;
    await t.fling(find.byType(ListView), const Offset(0, 400), 1000);
    await t.pumpAndSettle();
    expect(find.textContaining('مفيش اتصال بالخدمة'), findsOneWidget);
    expectAll('after a refresh');
    await t.tap(find.text('فلوسي'));
    await t.pumpAndSettle();
    await t.tap(find.text('حسابي'));
    await t.pumpAndSettle();
    expectAll('after another tab');
    await t.pumpWidget(const SizedBox());
  });

  testWidgets(
    'waiting for approval: one message with nothing to do, also without a network',
    (t) async {
      var away = false;
      await show(
        t,
        status: 'INACTIVE',
        awaiting: true,
        photo: {'inUse': false},
        more: (path) {
          if (away) throw http.ClientException('no network');
          return null;
        },
      );
      await t.tap(find.text('الطلبات'));
      await t.pumpAndSettle();
      void expectMessage() {
        expect(find.text('حسابك اتعمل'), findsOneWidget);
        expect(find.text('هنفعّله خلال 24 ساعة'), findsOneWidget);
        expect(find.textContaining('صورتك'), findsNothing);
        expect(find.textContaining('ابدأ الشغل'), findsNothing);
        expect(find.byType(FilledButton), findsNothing);
      }

      expectMessage();
      away = true;
      await readPage(t);
      await t.pumpAndSettle();
      expectMessage();
      await t.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the next Rider on this phone sees nothing of the one before them',
    (t) async {
      var second = false;
      final answers = Completer<void>();
      await show(
        t,
        overdue: true,
        more: (path) async {
          if (!second) {
            return switch (path) {
              '/api/rider/performance' => response(month),
              '/api/rider/photo' => face,
              _ => null,
            };
          }
          if (path.endsWith('auth/me')) {
            return response({
              'id': 'rider-2',
              'displayName': 'كريم سعيد',
              'role': 'RIDER',
            });
          }
          if (path.endsWith('auth/account')) {
            await answers.future;
            return response({
              'phone': '+201007654321',
              'displayName': 'كريم سعيد',
              'role': 'RIDER',
              'sessions': [],
            });
          }
          if (path.endsWith('live/rider/statement') ||
              path.endsWith('rider/photo/status')) {
            await answers.future;
            return http.Response('{}', 503);
          }
          return null;
        },
      );
      for (final known in ['01001234567', '★ 4.8', '92%', 'عمولة متأخرة']) {
        expect(find.text(known), findsOneWidget, reason: known);
      }
      expect(photo, findsOneWidget);
      final leave = find.text('تسجيل الخروج');
      await t.dragUntilVisible(
        leave,
        find.byType(ListView),
        const Offset(0, -300),
      );
      await t.pumpAndSettle();
      await t.tap(leave);
      await t.pumpAndSettle();
      second = true;
      await t.enterText(find.byType(TextField).first, '01007654321');
      await t.enterText(find.byType(TextField).last, 'synthetic password');
      await t.tap(find.text('تسجيل الدخول').last);
      await t.pumpAndSettle();
      expect(photo, findsNothing);
      await t.tap(find.text('حسابي'));
      await t.pumpAndSettle();
      expect(find.text('كريم سعيد'), findsOneWidget);
      for (final former in ['01001234567', '★ 4.8', '92%', 'عمولة متأخرة']) {
        expect(find.text(former), findsNothing, reason: former);
      }
      expect(photo, findsNothing);
      answers.complete();
      await t.pumpAndSettle();
      expect(find.text('01007654321'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    },
  );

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
      // Not this Rider's (yet): the list of offers, with the tabs.
      expect(find.byType(RiderNavBar), findsOneWidget);
      expect(notice, findsNothing);
      await t.pumpWidget(const SizedBox());
    },
  );
}
