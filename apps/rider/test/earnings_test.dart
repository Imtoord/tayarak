import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_api/tayarak_api.dart';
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
}
