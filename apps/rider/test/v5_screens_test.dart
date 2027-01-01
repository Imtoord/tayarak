// Design v5 (owner, 19 December 2026): the new Rider screens show only the service's own figures.
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';
import 'package:tayarak_rider/connected_rider.dart';
import 'package:tayarak_rider/l10n_en.dart';
import 'package:tayarak_rider/rider_design.dart';
import 'package:tayarak_rider/rider_earnings.dart';
import 'package:tayarak_rider/rider_home.dart';
import 'package:tayarak_rider/rider_profile.dart' show ProfileFacts;

import 'connected_test.dart' show response;
import 'pages.dart';

Widget host(Widget child) => MaterialApp(
  theme: tayarakTheme(),
  locale: const Locale('ar'),
  supportedLocales: const [Locale('ar')],
  localizationsDelegates: GlobalMaterialLocalizations.delegates,
  home: child,
);

Map<String, Object?> row(
  String kind,
  String order,
  int amount, {
  bool reversed = false,
}) => {
  'id': '$kind-$order-$amount',
  'kind': kind,
  'orderId': order,
  'amountPiasters': amount,
  'recordedAt': DateTime.now().toUtc().toIso8601String(),
  if (reversed) 'reversedAt': DateTime.now().toUtc().toIso8601String(),
};

Map<String, Object?> statement(
  List<Map<String, Object?>> rows, {
  Map<String, int> position = const {},
  Map<String, Object?>? due,
}) {
  final now = DateTime.now().toUtc();
  return {
    'period': 'WEEK',
    'periodStart': now.subtract(const Duration(days: 3)).toIso8601String(),
    'periodEnd': now.add(const Duration(days: 4)).toIso8601String(),
    'position': position,
    'rows': rows,
    'commissionDue': ?due,
  };
}

TayarakApi serve(Future<http.Response> Function(String path) answer) =>
    TayarakApi(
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
        if (path.endsWith('auth/me')) {
          return response({
            'id': 'rider',
            'displayName': 'طارق عزيز',
            'role': 'RIDER',
          });
        }
        return answer(path);
      }),
    );

/// A signed-in Rider on [serve].
Future<TayarakApi> signedIn(
  Future<http.Response> Function(String path) answer,
) async {
  final api = serve(answer);
  await api.login('+10000000000', 'synthetic password', requiredRole: 'RIDER');
  return api;
}

void main() {
  setUpAll(() => addEnglish(riderEnglish));
  tearDown(() => appLanguage.value = AppLanguage.ar);

  testWidgets(
    'delivered: the earning is the fee less the commission recorded on that order',
    (t) async {
      final api = await signedIn(
        (path) async => path.endsWith('live/rider/statement')
            ? response(
                statement([
                  row('CUSTOMER_FEE_COLLECTION', 'order-1', 1920),
                  row('RIDER_COMMISSION_ACCRUAL', 'order-1', 320),
                  row('RIDER_COMMISSION_ACCRUAL', 'order-2', 999),
                ]),
              )
            : http.Response('{}', 404),
      );
      var statementOpened = false;
      await t.pumpWidget(
        host(
          DeliveredScreen(
            api: api,
            delivered: const Delivered(
              orderId: 'order-1',
              feePiasters: 1920,
              paidShopsPiasters: 10500,
              collectedPiasters: 12420,
            ),
            onStatement: () => statementOpened = true,
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(find.text('اتسلّم، تسلم إيدك'), findsOneWidget);
      expect(find.text('كسبت من التوصيلة دي'), findsOneWidget);
      expect(find.text(egp(1600)), findsOneWidget, reason: '19.20 − 3.20');
      expect(find.text(egp(10500)), findsOneWidget, reason: 'paid the shop');
      expect(find.text(egp(12420)), findsOneWidget, reason: 'took in cash');
      expect(find.text(egp(320)), findsOneWidget, reason: 'its commission');
      expect(find.text(egp(999)), findsNothing, reason: 'another order');
      await expectLater(t, meetsGuideline(androidTapTargetGuideline));
      await t.tap(find.text('افتح كشف حسابك'));
      await t.pumpAndSettle();
      expect(statementOpened, isTrue);
      api.close();
    },
  );

  testWidgets(
    'delivered without the commission yet: the fee collected, never a guessed earning',
    (t) async {
      final api = await signedIn((path) async => http.Response('{}', 503));
      await t.pumpWidget(
        host(
          DeliveredScreen(
            api: api,
            delivered: const Delivered(
              orderId: 'order-1',
              feePiasters: 1920,
              paidShopsPiasters: 0,
              collectedPiasters: 1920,
            ),
            onStatement: () {},
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(find.text('رسوم التوصيل اللي حصّلتها'), findsOneWidget);
      expect(find.text('كسبت من التوصيلة دي'), findsNothing);
      expect(find.text('دفعت للمحل'), findsNothing, reason: 'nothing paid');
      expect(find.text('العمولة عليها هتظهر في كشف حسابك'), findsOneWidget);
      api.close();
    },
  );

  testWidgets('the problem sheet lists the topics the service knows', (
    t,
  ) async {
    var support = 0;
    final topics = <String>[];
    await t.pumpWidget(
      host(
        Scaffold(
          body: ProblemSheet(
            code: 'TTE88Y',
            place: 'كشري أبو علي',
            onTopic: topics.add,
            onSupport: () => support++,
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('إيه المشكلة؟'), findsOneWidget);
    expect(find.textContaining('TTE88Y'), findsOneWidget);
    for (final key in ProblemSheet.icons.keys) {
      expect(find.text(supportTopics[key]!), findsOneWidget);
    }
    await t.tap(find.text(supportTopics['LATE']!));
    await t.ensureVisible(find.text('كلّم الدعم'));
    await t.pumpAndSettle();
    await t.tap(find.text('كلّم الدعم'));
    expect(topics, ['LATE']);
    expect(support, 1);
    await expectLater(t, meetsGuideline(androidTapTargetGuideline));
  });

  for (final (photo, button) in [
    (<String, Object?>{'inUse': false}, true),
    (
      <String, Object?>{'inUse': false, 'waitingSince': '2026-12-19T10:00:00Z'},
      false,
    ),
  ]) {
    testWidgets(
      'waiting for approval: the photo step ${button ? 'is next' : 'is done'}',
      (t) async {
        final api = await signedIn(
          (path) async => path.endsWith('rider/photo/status')
              ? response(photo)
              : http.Response('{}', 404),
        );
        await t.pumpWidget(
          host(
            Scaffold(
              body: ListView(
                children: [
                  ApprovalSteps(
                    api: api,
                    facts: ValueNotifier(ProfileFacts()),
                    onPhoto: () {},
                    onSupport: () {},
                  ),
                ],
              ),
            ),
          ),
        );
        await t.pumpAndSettle();
        expect(find.text('حسابك اتعمل'), findsOneWidget);
        expect(find.text('موافقة الإدارة'), findsOneWidget);
        expect(find.text('هنتواصل معاك خلال 24 ساعة'), findsOneWidget);
        expect(find.text('صوّر صورتك'), button ? findsOneWidget : findsNothing);
        api.close();
      },
    );
  }

  testWidgets(
    'offline: one «ابدأ الشغل» and the account lines the service answered',
    (t) async {
      final api = serve((path) async {
        if (path.endsWith('rider/self')) {
          return response({
            'activeMasterOrderCount': 0,
            'rider': {
              'status': 'ACTIVE',
              'online': false,
              'vehicleType': 'MOTORCYCLE',
            },
            'offers': [],
          });
        }
        if (path.endsWith('rider/photo/status')) {
          return response({'inUse': true});
        }
        if (path.endsWith('rider/route')) {
          return response({'route': null, 'geometryState': 'NO_ROUTE'});
        }
        return http.Response('{}', 404);
      });
      await api.login(
        '+10000000000',
        'synthetic password',
        requiredRole: 'RIDER',
      );
      t.view.physicalSize = const Size(1170, 3600);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      await t.pumpWidget(host(ConnectedRider(client: api)));
      await t.pumpAndSettle();
      await readPage(t);
      await t.pumpAndSettle();
      // The page is for the work: no name, no greeting.
      expect(find.textContaining('طارق'), findsNothing);
      expect(find.text('انت مش متصل دلوقتي'), findsOneWidget);
      expect(find.textContaining('ابدأ الشغل'), findsOneWidget);
      expect(find.text('حساب شغّال'), findsOneWidget);
      expect(find.text('اتقبلت'), findsOneWidget, reason: 'the photo');
      expect(find.text('موتوسيكل'), findsOneWidget);
      expect(find.text('مستني طلب'), findsNothing);
      await t.pumpWidget(const SizedBox());
      api.close();
    },
  );

  testWidgets(
    'money: earnings and commission apart, and «حساباتك» opens each money screen',
    (t) async {
      final api = await signedIn(
        (path) async => path.endsWith('live/rider/statement')
            ? response(
                statement(
                  [
                    row('CUSTOMER_FEE_COLLECTION', 'order-1', 1920),
                    row('RIDER_COMMISSION_ACCRUAL', 'order-1', 320),
                  ],
                  position: {'commission_outstanding_piasters': 1920},
                  due: {'overdue': true, 'dueDays': 7},
                ),
              )
            : http.Response('{}', 404),
      );
      var opened = 0;
      t.view.physicalSize = const Size(1170, 3600);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      await t.pumpWidget(
        host(
          Scaffold(
            body: ListView(
              children: [
                RiderEarningsPage(
                  api: api,
                  onStatement: () => opened++,
                  accounts: [
                    KitRow(
                      icon: Icons.receipt_long_outlined,
                      title: 'حسابي مع طيارك',
                      onTap: () => opened++,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
      await t.pumpAndSettle();
      expect(find.text(egp(1600)), findsWidgets, reason: 'earned, today');
      expect(find.text('+ ${egp(1600)}'), findsOneWidget);
      expect(find.text('عمولة ${egp(320)}'), findsOneWidget);
      expect(find.text('عليك عمولة ${egp(1920)}'), findsOneWidget);
      expect(find.textContaining('عدّى ميعادها'), findsOneWidget);
      await t.tap(find.text('كشف الحساب'));
      await t.tap(find.text('حسابي مع طيارك'));
      expect(opened, 2);
      expect(find.text('حساباتك'), findsOneWidget);
      api.close();
    },
  );

  testWidgets('commission not yet due: the card names the day it falls due', (
    t,
  ) async {
    // 08:00 UTC is 10:00 or 11:00 in Cairo: the same day, whatever the season.
    final oldest = DateTime.utc(2026, 12, 1, 8);
    final api = await signedIn(
      (path) async => path.endsWith('live/rider/statement')
          ? response(
              statement(
                [row('RIDER_COMMISSION_ACCRUAL', 'order-1', 320)],
                position: {'commission_outstanding_piasters': 320},
                due: {
                  'overdue': false,
                  'dueDays': 3,
                  'oldestUnpaidAt': oldest.toIso8601String(),
                },
              ),
            )
          : http.Response('{}', 404),
    );
    t.view.physicalSize = const Size(1170, 3600);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    await t.pumpWidget(
      host(
        Scaffold(
          body: ListView(
            children: [
              RiderEarningsPage(
                api: api,
                onStatement: () {},
                accounts: const [],
              ),
            ],
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('سدّدها للمالية قبل 4/12'), findsOneWidget);
    expect(find.textContaining('عدّى ميعادها'), findsNothing);
    api.close();
  });

  testWidgets(
    'an offer staff sent to one Rider shows its time; an open offer waits for the answer',
    (t) async {
      final api = serve((path) async {
        if (path.endsWith('rider/self')) {
          return response({
            'activeMasterOrderCount': 0,
            'rider': {'status': 'ACTIVE', 'online': true},
            'offers': [
              {
                'id': 'timed',
                'job': {'orderId': 'order-1'},
                'expiresAt': DateTime.now()
                    .add(const Duration(seconds: 90))
                    .toIso8601String(),
                'shops': ['كشري أبو علي'],
                'shopCount': 1,
                'routeMeters': 2400,
                'earningsPiasters': 1600,
                'cashNeededPiasters': 10500,
              },
              {
                'id': 'open',
                'job': {'orderId': 'order-2'},
                'expiresAt': DateTime.now()
                    .add(const Duration(days: 300))
                    .toIso8601String(),
                'shops': ['بيتزا روما'],
                'shopCount': 1,
                'earningsPiasters': 1800,
                'cashNeededPiasters': 0,
                'routeMeters': 1800,
                'customerCashPiasters': 12100,
              },
            ],
          });
        }
        if (path.endsWith('rider/route')) {
          return response({'route': null, 'geometryState': 'NO_ROUTE'});
        }
        return http.Response('{}', 404);
      });
      await api.login(
        '+10000000000',
        'synthetic password',
        requiredRole: 'RIDER',
      );
      t.view.physicalSize = const Size(1170, 5000);
      t.view.devicePixelRatio = 3;
      addTearDown(t.view.reset);
      await t.pumpWidget(host(ConnectedRider(client: api)));
      await t.pumpAndSettle();
      await readPage(t);
      await t.pumpAndSettle();
      expect(find.text('العروض المتاحة'), findsOneWidget);
      expect(find.byType(OfferCountdown), findsOneWidget);
      expect(find.byType(TimeBar), findsOneWidget);
      expect(find.text('مستني ردك'), findsOneWidget);
      expect(find.text(egp(1600)), findsOneWidget, reason: 'هتكسب');
      expect(find.text(egp(10500)), findsOneWidget, reason: 'ادفع للمحل');
      expect(find.text('مفيش'), findsOneWidget, reason: 'no cash for the shop');
      expect(find.text('2.4 كم'), findsOneWidget);
      // A real order says what the customer pays; the distance gives way to it.
      expect(find.text(egp(12100)), findsOneWidget);
      expect(find.text('خُد من العميل'), findsOneWidget);
      expect(find.text('1.8 كم'), findsNothing);
      expect(find.text('اقبل الطلب'), findsNWidgets(2));
      expect(find.text('مش هقدر'), findsNWidgets(2));
      await t.pumpWidget(const SizedBox());
      api.close();
    },
  );
}
