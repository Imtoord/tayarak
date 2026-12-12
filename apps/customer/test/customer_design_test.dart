import 'package:flutter_test/flutter_test.dart';
import 'package:tayarak_customer/customer_design.dart';

void main() {
  test(
    '«طلباتي» filter groups: unknown statuses stay visible as in progress',
    () {
      expect(orderGroup('DELIVERED'), OrderFilter.delivered);
      expect(orderGroup('RETURNED'), OrderFilter.delivered);
      expect(orderGroup('CANCELLED'), OrderFilter.cancelled);
      for (final s in [
        'PENDING_CONFIRMATION',
        'CONFIRMED',
        'OUT_FOR_DELIVERY',
        'CANCELLATION_REQUESTED',
        'SOMETHING_NEW',
      ]) {
        expect(orderGroup(s), OrderFilter.active, reason: s);
      }
    },
  );
}
