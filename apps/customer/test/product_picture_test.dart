import 'package:tayarak_customer/connected_customer.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('lists and cards load the small copy, big places the full picture', () {
    bool small(double w, double h, double ratio) => ProductPicture.small(
      BoxConstraints.tightFor(width: w, height: h),
      ratio,
    );
    expect(small(56, 56, 3), isTrue, reason: 'cart and search rows');
    expect(small(180, 156, 3), isTrue, reason: 'a half-width card');
    expect(small(360, 313, 3), isFalse, reason: 'a full-width picture');
    expect(small(200, 200, 3.5), isFalse, reason: 'a dense screen');
    expect(
      ProductPicture.small(const BoxConstraints(), 3),
      isFalse,
      reason: 'unknown size: full picture',
    );
  });
}
