part of 'tayarak_api.dart';

enum CheckoutFundingMode {
  riderCod(
    'RIDER_COD',
    'CASH_ON_DELIVERY',
    'RIDER',
    'RIDER',
    'CUSTOMER',
    false,
  ),
  customerDirect(
    'CUSTOMER_DIRECT',
    'SANDBOX_MANUAL',
    'MERCHANT',
    'CUSTOMER',
    null,
    false,
  ),
  platformMerchant(
    'PLATFORM_MERCHANT',
    'SANDBOX_PSP',
    'PLATFORM',
    'PLATFORM',
    null,
    true,
  ),
  platformRider(
    'PLATFORM_RIDER',
    'SANDBOX_PSP',
    'PLATFORM',
    'RIDER',
    'PLATFORM',
    true,
  );

  const CheckoutFundingMode(
    this.code,
    this.rail,
    this.customerPayee,
    this.initialPayer,
    this.riderReimbursedBy,
    this.platformCustody,
  );
  final String code, rail, customerPayee, initialPayer;
  String get label => switch (this) {
    CheckoutFundingMode.riderCod => tr(
      'المندوب يدفع للمحل • تعويضه عند التسليم',
    ),
    CheckoutFundingMode.customerDirect => tr('أنت تدفع للمحل'),
    CheckoutFundingMode.platformMerchant => tr(
      'أنت تدفع لطيارك، وهي تحوّل للمحل',
    ),
    CheckoutFundingMode.platformRider => tr(
      'أنت تدفع لطيارك، وهي ترجّع للمندوب',
    ),
  };
  final String? riderReimbursedBy;
  final bool platformCustody;
  String get shortLabel => switch (this) {
    CheckoutFundingMode.riderCod => tr('المندوب يدفع للمحل'),
    CheckoutFundingMode.customerDirect => tr('دفع مباشر للمحل'),
    CheckoutFundingMode.platformMerchant => tr('طيارك تدفع للمحل'),
    CheckoutFundingMode.platformRider => tr('طيارك ترجّع للمندوب'),
  };
  static CheckoutFundingMode parse(dynamic raw) => values.firstWhere(
    (m) => m.code == raw,
    orElse: () =>
        throw ApiException(502, tr('حصلت مشكلة في الطلب. جرّب تاني.')),
  );
}

String _checkoutId(dynamic raw) {
  final value = text(raw);
  if (!RegExp(r'^[A-Za-z0-9_-]{1,128}$').hasMatch(value)) {
    throw ApiException(502, tr('حصلت مشكلة في الطلب. جرّب تاني.'));
  }
  return value;
}

String _checkoutLabel(dynamic raw, [int max = 500]) {
  final value = text(raw);
  if (value.length > max ||
      RegExp(r'[\x00-\x08\x0B\x0C\x0E-\x1F]').hasMatch(value)) {
    throw ApiException(502, tr('حصلت مشكلة في الطلب. جرّب تاني.'));
  }
  return value;
}

DateTime _checkoutUtc(dynamic raw) {
  final value = text(raw), date = DateTime.tryParse(value);
  if (date == null ||
      !RegExp(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$').hasMatch(value) ||
      date.toUtc().toIso8601String() != value) {
    throw ApiException(502, tr('وقت طلب تجريبي غير صالح.'));
  }
  return date;
}

void _checkoutMarkers(Json value) {
  if (value['isSandbox'] != true ||
      value['realCheckoutEnabled'] != false ||
      value['providerRequestSent'] != false ||
      value['verifiedFunds'] != false ||
      value['reviewVersion'] != 'SANDBOX_CHECKOUT_REVIEW_V1' ||
      value['termsVersion'] != 'SANDBOX_GOODS_V1') {
    throw ApiException(502, tr('الطلب التجريبي غير متاح.'));
  }
}

class SandboxCheckoutBranch {
  SandboxCheckoutBranch.fromJson(Json value)
    : id = _checkoutId(value['branchId']),
      label = _checkoutLabel(value['branchLabel']),
      vendorName = _checkoutLabel(value['vendorName']),
      goodsPiasters = integer(value['goodsPiasters']);
  final String id, label, vendorName;
  final int goodsPiasters;
}

class SandboxCheckoutReview {
  SandboxCheckoutReview.fromJson(Json value, this.quote) {
    _checkoutMarkers(value);
    if (value['sandboxCheckoutEnabled'] != true) {
      throw ApiException(502, tr('الطلب التجريبي غير متاح.'));
    }
    cartVersion = integer(value['cartVersion']);
    destination = _checkoutLabel(value['destinationLabel']);
    final q = jsonObject(value['quote']);
    if (q['id'] != quote.id ||
        QuoteVehicle.parse(q['vehicleType']) != quote.vehicle ||
        q['currency'] != 'EGP' ||
        q['isMock'] != true ||
        _checkoutUtc(q['expiresAt']) != quote.expiresAt ||
        integer(q['productsTotalPiasters']) != quote.goodsPiasters ||
        integer(q['deliveryFeePiasters']) != quote.deliveryPiasters ||
        integer(q['grandTotalPiasters']) != quote.totalPiasters) {
      throw ApiException(
        502,
        tr('الأسعار اتغيرت. راجع الطلب تاني قبل ما تدفع.'),
      );
    }
    branches = List.unmodifiable(
      objects(value['branches']).map(SandboxCheckoutBranch.fromJson),
    );
    if (branches.length != quote.vendors ||
        branches.isEmpty ||
        branches.map((b) => b.id).toSet().length != branches.length ||
        branches.fold<int>(0, (sum, b) => integer(sum + b.goodsPiasters)) !=
            quote.goodsPiasters) {
      throw ApiException(
        502,
        tr('الأسعار اتغيرت. راجع الطلب تاني قبل ما تدفع.'),
      );
    }
    final seen = <CheckoutFundingMode>{};
    for (final option in objects(value['options'])) {
      final mode = CheckoutFundingMode.parse(option['mode']);
      if (!seen.add(mode) ||
          option['rail'] != mode.rail ||
          option['customerGoodsPayee'] != mode.customerPayee ||
          option['merchantInitialPayer'] != mode.initialPayer ||
          option['riderReimbursedBy'] != mode.riderReimbursedBy ||
          option['platformGoodsCustody'] != mode.platformCustody) {
        throw ApiException(502, tr('حصلت مشكلة في الطلب. جرّب تاني.'));
      }
    }
    if (seen.length != CheckoutFundingMode.values.length) {
      throw ApiException(502, tr('حصلت مشكلة في الطلب. جرّب تاني.'));
    }
    modes = List.unmodifiable(CheckoutFundingMode.values.where(seen.contains));
  }
  final SandboxCustomerQuote quote;
  late final int cartVersion;
  late final String destination;
  late final List<SandboxCheckoutBranch> branches;
  late final List<CheckoutFundingMode> modes;
}

class SandboxCheckoutCommand {
  SandboxCheckoutCommand(
    this.review,
    Map<String, CheckoutFundingMode> choices, {
    this.promotion,
    String? substitutionPreference,
  }) : key = mutationKey() {
    if (substitutionPreference != null &&
        !substitutionPreferenceLabels.containsKey(substitutionPreference)) {
      throw ApiException(400, tr('اختار هنعمل إيه لو منتج ناقص.'));
    }
    if (review.quote.expired ||
        choices.length != review.branches.length ||
        review.branches.any((b) => !review.modes.contains(choices[b.id]))) {
      throw ApiException(409, tr('راجع السعر وطريقة الدفع لكل محل.'));
    }
    body = Map.unmodifiable({
      'cartVersion': review.cartVersion,
      'quoteId': review.quote.id,
      'reviewVersion': 'SANDBOX_CHECKOUT_REVIEW_V1',
      'termsVersion': 'SANDBOX_GOODS_V1',
      'consent': true,
      'promotionCode': ?promotion?.code,
      'substitutionPreference': ?substitutionPreference,
      'branches': List.unmodifiable(
        review.branches.map(
          (b) => Map<String, dynamic>.unmodifiable({
            'branchId': b.id,
            'mode': choices[b.id]!.code,
            'rail': choices[b.id]!.rail,
            'expectedGoodsPiasters': b.goodsPiasters,
          }),
        ),
      ),
    });
  }
  final SandboxCheckoutReview review;

  /// The code the customer applied, if any. One per order.
  final PromotionPreview? promotion;
  final String key;
  late final Json body;
}

class SandboxCheckoutReceipt {
  SandboxCheckoutReceipt.fromJson(Json value, SandboxCheckoutCommand command) {
    _checkoutMarkers(value);
    final review = command.review, quote = review.quote;
    if (value['sandboxOrderCreated'] != true ||
        value['finalCheckoutAvailable'] != false ||
        value['currency'] != 'EGP' ||
        value['status'] != 'PENDING_CONFIRMATION' ||
        integer(value['productsTotalPiasters']) != quote.goodsPiasters) {
      throw ApiException(502, tr('إيصال الطلب التجريبي غير صالح.'));
    }
    id = _checkoutId(value['id']);
    integer(value['version']);
    _checkoutId(value['regionId']);
    final q = jsonObject(value['deliveryQuote']);
    if (q['id'] != quote.id ||
        q['vehicleType'] != quote.vehicle.code ||
        q['currency'] != 'EGP' ||
        integer(q['productsTotalPiasters']) != quote.goodsPiasters ||
        integer(q['deliveryFeePiasters']) != quote.deliveryPiasters ||
        integer(q['grandTotalPiasters']) != quote.totalPiasters) {
      throw ApiException(502, tr('الطلب اتغير. ابدأ من جديد.'));
    }
    final vendors = objects(value['vendorOrders']),
        consents = objects(value['fundingConsents']);
    if (vendors.length != review.branches.length ||
        consents.length != vendors.length) {
      throw ApiException(502, tr('موافقة كل المحلات مطلوبة.'));
    }
    final vendorByBranch = <String, String>{}, ids = <String>{};
    for (final vendor in vendors) {
      final branch = _checkoutId(vendor['branchId']),
          vendorId = _checkoutId(vendor['id']);
      final matches = review.branches.where((b) => b.id == branch);
      if (matches.length != 1 ||
          vendorByBranch.containsKey(branch) ||
          !ids.add(vendorId) ||
          vendor['status'] != 'PENDING' ||
          integer(vendor['itemTotalPiasters']) !=
              matches.single.goodsPiasters) {
        throw ApiException(502, tr('الطلب اتغير. ابدأ من جديد.'));
      }
      integer(vendor['version']);
      vendorByBranch[branch] = vendorId;
    }
    final seenBranches = <String>{}, intents = <String>{};
    final chosen = objects(command.body['branches']);
    for (final consent in consents) {
      final branch = _checkoutId(consent['branchId']);
      final matches = chosen.where((b) => b['branchId'] == branch);
      if (matches.length != 1 ||
          !seenBranches.add(branch) ||
          !intents.add(_checkoutId(consent['intentId'])) ||
          consent['vendorOrderId'] != vendorByBranch[branch] ||
          consent['mode'] != matches.single['mode'] ||
          consent['rail'] != matches.single['rail'] ||
          integer(consent['goodsPiasters']) !=
              matches.single['expectedGoodsPiasters']) {
        throw ApiException(502, tr('الطلب اتغير. ابدأ من جديد.'));
      }
      _checkoutUtc(consent['acceptedAt']);
    }
    vendorCount = vendors.length;
    final applied = command.promotion;
    if (applied == null) {
      if (value['promotion'] != null) {
        throw ApiException(502, tr('الخصم اتغير. راجع الطلب تاني.'));
      }
      discountPiasters = 0;
    } else {
      // The service prices the code again at the moment of the order; the receipt must add up exactly.
      final p = jsonObject(value['promotion']);
      discountPiasters = integer(p['discountPiasters']);
      if (p['code'] != applied.code ||
          integer(p['goodsDiscountPiasters']) +
                  integer(p['deliveryDiscountPiasters']) !=
              discountPiasters ||
          discountPiasters > quote.totalPiasters ||
          integer(p['payablePiasters']) !=
              quote.totalPiasters - discountPiasters) {
        throw ApiException(502, tr('الخصم اتغير. راجع الطلب تاني.'));
      }
    }
    totalPiasters = quote.totalPiasters - discountPiasters;
  }
  late final String id;

  /// [totalPiasters] is what the customer pays: goods and delivery, less the discount.
  late final int vendorCount, totalPiasters, discountPiasters;
}
