import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tayarak_api/tayarak_api.dart';
import 'package:tayarak_rider/rider_design.dart';
import 'package:tayarak_rider/rider_earnings.dart';

Map<String, Object?> row(
  String id,
  String kind,
  String order,
  int amount,
  String at, {
  bool reversed = false,
}) => {
  'id': id,
  'kind': kind,
  'orderId': order,
  'amountPiasters': amount,
  'recordedAt': at,
  if (reversed) 'reversedBy': {'id': 'x'},
};

void main() {
  test(
    'one earning per delivery: its fee less its commission, newest first',
    () {
      final statement = LiveStatement.fromJson({
        'period': 'WEEK',
        'periodStart': '2026-12-12T22:00:00Z',
        'periodEnd': '2026-12-19T22:00:00Z',
        'position': <String, Object?>{},
        'rows': [
          row(
            '1',
            'CUSTOMER_GOODS_COLLECTION',
            'order-a',
            15000,
            '2026-12-17T08:00:00Z',
          ),
          row(
            '2',
            'CUSTOMER_FEE_COLLECTION',
            'order-a',
            4000,
            '2026-12-17T08:00:00Z',
          ),
          row(
            '3',
            'RIDER_COMMISSION_ACCRUAL',
            'order-a',
            600,
            '2026-12-17T08:00:00Z',
          ),
          row(
            '4',
            'CUSTOMER_FEE_COLLECTION',
            'order-b',
            3500,
            '2026-12-17T10:30:00Z',
          ),
          row(
            '5',
            'CUSTOMER_FEE_COLLECTION',
            'order-c',
            9900,
            '2026-12-17T11:00:00Z',
            reversed: true,
          ),
          row(
            '6',
            'MERCHANT_GOODS_PAYMENT',
            'order-b',
            20000,
            '2026-12-17T10:00:00Z',
          ),
        ],
      });
      final earnings = earningsOf(statement);
      expect(earnings.map((e) => e.orderId), ['order-b', 'order-a']);
      expect(earnings.map((e) => e.piasters), [3500, 3400]);
    },
  );

  testWidgets('«فلوسي» opens on today: its jobs, a ride too, what they earned '
      'and the commission owed, and nothing of yesterday', (tester) async {
    http.Response reply(Object? body) => http.Response(
      jsonEncode(body),
      200,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );
    final paths = <String>[];
    final api = TayarakApi(
      base: Uri.parse('https://api.example.com/api/'),
      transport: MockClient((r) async {
        if (r.url.path.endsWith('login')) {
          return reply({
            'accessToken': 'A' * 43,
            'expiresAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toIso8601String(),
          });
        }
        if (r.url.path.endsWith('me')) {
          return reply({
            'id': 'rider',
            'displayName': 'مندوب تجريبي',
            'role': 'RIDER',
          });
        }
        paths.add(r.url.path);
        return reply({
          'period': 'WEEK',
          'periodStart': '2026-12-18T22:00:00Z',
          'periodEnd': '2026-12-25T22:00:00Z',
          'position': {'commission_outstanding_piasters': 975},
          'rows': [
            row(
              '1',
              'CUSTOMER_FEE_COLLECTION',
              'an-order',
              4000,
              '2026-12-24T08:00:00Z',
            ),
            row(
              '2',
              'RIDER_COMMISSION_ACCRUAL',
              'an-order',
              600,
              '2026-12-24T08:00:00Z',
            ),
            row(
              '3',
              'CUSTOMER_FEE_COLLECTION',
              'a-ride',
              2500,
              '2026-12-24T17:04:00Z',
            ),
            row(
              '4',
              'RIDER_COMMISSION_ACCRUAL',
              'a-ride',
              375,
              '2026-12-24T17:04:00Z',
            ),
            row(
              '5',
              'CUSTOMER_FEE_COLLECTION',
              'of-yesterday',
              9900,
              '2026-12-23T12:00:00Z',
            ),
          ],
        });
      }),
    );
    addTearDown(api.close);
    await api.login(
      '+10000000000000',
      'synthetic test password',
      requiredRole: 'RIDER',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: RiderEarningsPage(
              api: api,
              clock: () => DateTime.utc(2026, 12, 24, 18),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('2'), findsOneWidget);
    expect(find.text(egp(3400 + 2125)), findsOneWidget);
    final figure = find.ancestor(
      of: find.text('عمولة عليك'),
      matching: find.byType(DarkFigure),
    );
    expect(tester.widget<DarkFigure>(figure).value, egp(975));
    expect(paths.toSet(), {'/api/live/rider/statement'});
  });
}
