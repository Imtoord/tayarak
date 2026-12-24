import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:tayarak_api/l10n.dart';
import 'package:tayarak_api/returns_screen.dart';
import 'package:tayarak_api/rider_funding_screen.dart';
import 'package:tayarak_api/rider_performance_screen.dart';
import 'package:tayarak_api/settlements_screen.dart';
import 'package:tayarak_api/support_screen.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_api/ui.dart';

import 'english_check.dart';
import 'returns_test.dart' as returns;
import 'rider_funding_test.dart' as funding;
import 'rider_performance_test.dart' as performance;
import 'settlements_test.dart' as settlements;
import 'support_test.dart' as support;

/// Money, day, time and support title texts come from egp(), cairoDay(),
/// cairoMoment() and support.dart, which the other half of the package
/// translation owns (tayarak_api.dart, ui.dart, support.dart). They are allowed
/// here so these tests check this half's screens on their own; once both halves
/// are in, these values hold no Arabic and the allowance does nothing.
Set<String> otherHalf({
  List<int> piasters = const [],
  List<String> days = const [],
  List<String> moments = const [],
  List<Json> tickets = const [],
}) => {
  for (final p in piasters) egp(p),
  for (final d in days) cairoDay(DateTime.parse('${d}T12:00:00Z')),
  for (final m in moments) cairoMoment(DateTime.parse(m)),
  for (final t in tickets) SupportTicket.fromJson(t).title,
};

void main() {
  tearDown(() => appLanguage.value = AppLanguage.ar);

  test('counts, durations, rates and labels follow the language', () {
    expect(ordersText(1), 'طلب واحد');
    expect(ordersText(5), '5 طلبات');
    expect(durationLabel(65 * 60), 'ساعة و5 دقايق');
    useEnglish();
    expect(ordersText(1), '1 order');
    expect(ordersText(5), '5 orders');
    expect(shopsText(12), '12 shops');
    expect(durationLabel(20), 'Less than a minute');
    expect(durationLabel(25 * 60), '25 min');
    expect(durationLabel(125 * 60), '2 hours 5 min');
    expect(percentLabel(6667), '66.7%');
    expect(
      RatingSummary.fromJson({'average': 4.5, 'count': 12}).label,
      '4.5 • 12 reviews',
    );
    expect(QuoteVehicle.tuktuk.label, 'Tuk-tuk');
    expect(CheckoutFundingMode.riderCod.shortLabel, 'The Rider pays the shop');
    expect(reorderReasons['PRICE_CHANGED'], 'The price changed');
    expect(
      SyntheticQuoteDestination.first.text,
      'Test point A • made-up address for testing only',
    );
  });

  testWidgets('the Rider performance page is in English and left to right', (
    tester,
  ) async {
    useEnglish();
    final api = await performance.rider(
      (request) async => performance.json(performance.figures()),
    );
    await showEnglish(
      tester,
      RiderPerformanceScreen(
        api: api,
        clock: () => DateTime.utc(2026, 1, 10, 12),
      ),
    );
    expect(find.text('My performance'), findsOneWidget);
    expect(find.text('66.7%'), findsOneWidget);
    expect(find.text('25 min'), findsOneWidget);
    expectEnglish(
      tester,
      find.byType(RiderPerformanceScreen),
      fromServer: otherHalf(days: ['2026-01-04', '2026-01-10']),
    );
  });

  testWidgets('the settlement account is in English and left to right', (
    tester,
  ) async {
    useEnglish();
    final api = await settlements.signedIn(
      (request) async => request.url.path.endsWith('current')
          ? settlements.reply(settlements.accrual())
          : settlements.reply({
              ...settlements.markers,
              'items': [settlements.statement()],
              'nextBefore': null,
            }),
    );
    await showEnglish(tester, SettlementsScreen(api: api));
    expect(find.text('Your share of delivery fees'), findsOneWidget);
    expect(find.textContaining('Weekly statement • 2 orders'), findsOneWidget);
    expectEnglish(
      tester,
      find.byType(SettlementsScreen),
      fromServer: otherHalf(piasters: [8000, 10000, 2000]),
    );
  });

  testWidgets('the Rider returns list is in English and left to right', (
    tester,
  ) async {
    useEnglish();
    final api = await returns.signedIn(
      'RIDER',
      (request) async => returns.reply(returns.page([returns.row()])),
    );
    await showEnglish(tester, ReturnsScreen(api: api));
    expect(find.text('Goods to return'), findsOneWidget);
    expect(find.text('I handed the goods to the branch'), findsOneWidget);
    expectEnglish(
      tester,
      find.byType(ReturnsScreen),
      fromServer: {
        'فرع تجريبي طويل الاسم جدًا علشان يلف',
        'محل تجريبي',
        'شارع تجريبي طويل',
        'منتج تجريبي',
        ...otherHalf(piasters: [12550]),
      },
    );
  });

  testWidgets('the goods money page is in English and left to right', (
    tester,
  ) async {
    useEnglish();
    final api = TayarakApi(
      base: Uri.parse('https://synthetic.example/api/'),
      transport: MockClient(
        (r) async =>
            funding.auth(r) ??
            funding.reply(
              funding.page(
                r.url.path.endsWith('/rider/arrangements')
                    ? [funding.row()]
                    : [],
              ),
            ),
      ),
    );
    await funding.login(api);
    await showEnglish(tester, RiderFundingScreen(api: api));
    expect(find.text('Goods money for your orders'), findsOneWidget);
    expect(
      find.text('You pay the shop, and the customer pays you back'),
      findsOneWidget,
    );
    expectEnglish(
      tester,
      find.byType(RiderFundingScreen),
      fromServer: {
        'فرع مقبول',
        'محل المندوب',
        ...otherHalf(piasters: [10000]),
      },
    );
  });

  testWidgets('the support list is in English and left to right', (
    tester,
  ) async {
    useEnglish();
    final api = await support.signedIn(
      'CUSTOMER',
      (request) async => support.json({
        'items': [
          support.ticket({'status': 'WAITING'}),
          support.ticket({'id': 't2', 'code': 'TCK002', 'unread': true}),
        ],
        'nextBefore': null,
      }),
    );
    await showEnglish(tester, SupportScreen(api: api));
    expect(find.text('Support'), findsOneWidget);
    expect(find.text('Tayarak replied to you'), findsOneWidget);
    expect(find.text('New reply'), findsOneWidget);
    expectEnglish(
      tester,
      find.byType(SupportScreen),
      fromServer: {
        'الطلب اتأخر',
        ...otherHalf(
          moments: ['2026-12-03T13:05:00.000Z'],
          tickets: [support.ticket()],
        ),
      },
    );
  });
}
