part of 'tayarak_api.dart';

/// Why a code cannot be used, in the customer's words. A code of another region reads exactly like an unknown one.
Map<String, String> get promotionReasonText => {
  'NOT_FOUND': tr('الكود ده مش موجود.'),
  'NOT_STARTED': tr('العرض لسه مابدأش.'),
  'EXPIRED': tr('العرض خلص.'),
  'MIN_TOTAL': tr('الطلب أقل من الحد الأدنى للعرض.'),
  'LIMIT_REACHED': tr('العرض خلص عدده.'),
  'CUSTOMER_LIMIT': tr('إنت استخدمت العرض ده قبل كده.'),
  'OTHER_REGION': tr('الكود ده مش موجود.'),
  'OTHER_BRANCH': tr('العرض ده لمحل مش في سلتك.'),
  'NOT_FOR_REAL_ORDERS': tr(
    'الكود ده مش شغال على الطلبات بالدفع عند الاستلام.',
  ),
  'PAUSED': tr('العرض متوقف دلوقتي.'),
};

/// What a code takes off the current cart (POST customer/cart/promotion-preview). Integer piasters, rounded down.
class PromotionPreview {
  PromotionPreview.fromJson(Json value)
    : eligible = value['eligible'] == true,
      code = value['code'] is String ? value['code'] as String : null,
      reason = value['reason'] is String ? value['reason'] as String : null,
      goodsDiscountPiasters = value['eligible'] == true
          ? integer(value['goodsDiscountPiasters'])
          : 0,
      deliveryDiscountPiasters = value['eligible'] == true
          ? integer(value['deliveryDiscountPiasters'])
          : 0,
      deliveryNeedsQuote = value['deliveryNeedsQuote'] == true,
      realOrdersEnabled = value['realOrdersEnabled'] == true {
    if (value['eligible'] is! bool ||
        (eligible && (code == null || reason != null)) ||
        (!eligible && !promotionReasonText.containsKey(reason)) ||
        (eligible &&
            integer(value['discountPiasters']) !=
                goodsDiscountPiasters + deliveryDiscountPiasters)) {
      throw ApiException(502, tr('رد الخصم مش مظبوط.'));
    }
  }
  final bool eligible, deliveryNeedsQuote, realOrdersEnabled;
  final String? code, reason;
  final int goodsDiscountPiasters, deliveryDiscountPiasters;
  int get discountPiasters => goodsDiscountPiasters + deliveryDiscountPiasters;

  /// The Arabic line for a refused code.
  String get message =>
      promotionReasonText[reason] ?? tr('الكود ده مينفعش دلوقتي.');
}
